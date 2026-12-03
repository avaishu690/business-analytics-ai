import { z } from 'zod';
import { buildSystemPrompt, buildUserMessage } from './catalogPrompt';
import type { PlannerOutcome, PlannerResult, QueryPlanner } from './types';

export type LlmPlannerErrorKind = 'rate_limited' | 'timeout' | 'unavailable' | 'bad_output';

export class LlmPlannerError extends Error {
  override name = 'LlmPlannerError';
  readonly kind: LlmPlannerErrorKind;
  readonly status?: number;

  constructor(kind: LlmPlannerErrorKind, message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.kind = kind;
    this.status = options.status;
  }
}

export interface LlmPlannerOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRows: number;
  /** Returns validator errors for a plan (empty when valid). Enables one self-repair round. */
  validate?: (plan: unknown) => string[];
  fetchImpl?: typeof fetch;
  /** Back-off before each retry of a 429/5xx response. */
  retryDelaysMs?: number[];
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const outcomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), plan: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal('unsupported'), reason: z.string().min(1).max(500) }),
]);

const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable().optional() }) })).min(1),
});

/** Extracts the JSON outcome from model text, tolerating <think> blocks and ``` fences. */
export function parseModelOutput(text: string): PlannerOutcome {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenced?.[1]) cleaned = fenced[1].trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) throw new LlmPlannerError('bad_output', 'Model reply contained no JSON object.');

  let json: unknown;
  try {
    json = JSON.parse(cleaned.slice(start, end + 1));
  } catch (err) {
    throw new LlmPlannerError('bad_output', 'Model reply was not valid JSON.', { cause: err });
  }
  // Some models return the bare plan; accept it and let the validator decide.
  if (typeof json === 'object' && json !== null && !('kind' in json) && 'dataset' in json) {
    return { kind: 'plan', plan: json };
  }
  const parsed = outcomeSchema.safeParse(json);
  if (!parsed.success) throw new LlmPlannerError('bad_output', 'Model reply did not match the expected shape.');
  return parsed.data.kind === 'plan'
    ? { kind: 'plan', plan: parsed.data.plan }
    : { kind: 'unsupported', reason: parsed.data.reason };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Plans via any OpenAI-compatible /chat/completions endpoint using plain fetch. */
export class LlmPlanner implements QueryPlanner {
  readonly name: string;
  private readonly options: LlmPlannerOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly retryDelaysMs: number[];
  private readonly systemPrompt: string;

  constructor(options: LlmPlannerOptions) {
    this.options = options;
    this.name = `llm:${options.model}`;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.retryDelaysMs = options.retryDelaysMs ?? [1500, 3000];
    this.systemPrompt = buildSystemPrompt(options.maxRows);
  }

  async plan(question: string): Promise<PlannerResult> {
    const messages: ChatMessage[] = [
      { role: 'system', content: this.systemPrompt },
      { role: 'user', content: buildUserMessage(question) },
    ];
    const firstReply = await this.complete(messages);
    const first = parseModelOutput(firstReply);
    if (first.kind === 'unsupported' || !this.options.validate) return { ...first, plannedBy: this.name };

    const errors = this.options.validate(first.plan);
    if (errors.length === 0) return { ...first, plannedBy: this.name };

    // Self-repair: give the model the validator's errors once.
    messages.push(
      { role: 'assistant', content: firstReply },
      {
        role: 'user',
        content: `The plan was rejected by the validator:\n- ${errors.join('\n- ')}\nReturn a corrected JSON object only.`,
      },
    );
    const repaired = parseModelOutput(await this.complete(messages));
    if (repaired.kind === 'plan' && this.options.validate(repaired.plan).length > 0) {
      throw new LlmPlannerError('bad_output', 'Model could not produce a valid plan after one repair attempt.');
    }
    return { ...repaired, plannedBy: this.name };
  }

  private async complete(messages: ChatMessage[]): Promise<string> {
    const url = `${this.options.baseUrl}/chat/completions`;
    const body = JSON.stringify({ model: this.options.model, temperature: 0, messages });

    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.options.apiKey}` },
          body,
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new LlmPlannerError('timeout', `LLM did not respond within ${this.options.timeoutMs} ms.`, { cause: err });
        }
        throw new LlmPlannerError('unavailable', 'Could not reach the LLM provider.', { cause: err });
      }

      if (response.ok) {
        const parsed = completionSchema.safeParse(await response.json().catch(() => null));
        const content = parsed.success ? parsed.data.choices[0]?.message.content : undefined;
        if (!content?.trim()) throw new LlmPlannerError('bad_output', 'LLM returned an empty completion.');
        return content;
      }

      await response.text().catch(() => '');
      const retryable = response.status === 429 || response.status >= 500;
      const delay = this.retryDelaysMs[attempt];
      if (retryable && delay !== undefined) {
        await sleep(delay);
        continue;
      }
      if (response.status === 429) {
        throw new LlmPlannerError('rate_limited', 'LLM provider rate limit reached.', { status: 429 });
      }
      throw new LlmPlannerError('unavailable', `LLM provider returned HTTP ${response.status}.`, {
        status: response.status,
      });
    }
  }
}
