import { describe, expect, it, vi } from 'vitest';
import { planErrors } from '../query/planValidator';
import { FallbackPlanner } from './fallbackPlanner';
import { LlmPlanner, LlmPlannerError, parseModelOutput } from './llmPlanner';
import { MockPlanner } from './mockPlanner';

const MAX_ROWS = 500;
const QUESTION = 'Which branches have the highest rejection rate?';
const VALID_PLAN = {
  dataset: 'onboarding',
  metrics: ['rejection_rate'],
  dimensions: ['branch'],
  filters: [],
  sort: { field: 'rejection_rate', direction: 'desc' },
};

const completion = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const status = (code: number) => new Response('{"error":"nope"}', { status: code });

function makePlanner(fetchImpl: typeof fetch) {
  return new LlmPlanner({
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'test-key',
    model: 'test/model',
    timeoutMs: 5_000,
    maxRows: MAX_ROWS,
    validate: (plan) => planErrors(plan, MAX_ROWS),
    fetchImpl,
    retryDelaysMs: [0, 0],
  });
}

interface SentRequest {
  model: string;
  temperature: number;
  messages: { role: string; content: string }[];
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): SentRequest {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
  return JSON.parse(String(init.body)) as SentRequest;
}

describe('LlmPlanner', () => {
  it('calls the OpenAI-compatible endpoint with auth, temperature 0 and the catalog prompt', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(completion(JSON.stringify({ kind: 'plan', plan: VALID_PLAN })));
    const result = await makePlanner(fetchMock).plan(QUESTION);

    expect(result).toEqual({ kind: 'plan', plan: VALID_PLAN, plannedBy: 'llm:test/model' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://llm.example.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-key');
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    const body = sentBody(fetchMock);
    expect(body.model).toBe('test/model');
    expect(body.temperature).toBe(0);
    const [system, user] = body.messages;
    expect(system?.role).toBe('system');
    expect(system?.content).toContain('You NEVER write SQL');
    expect(system?.content).toContain('rejection_rate');
    expect(system?.content).toContain('RETAIL | SME | CORPORATE');
    expect(user?.content).toContain(QUESTION);
  });

  it('strips <think> blocks and code fences before parsing', () => {
    const text = `<think>reasoning about the {catalog}</think>\n\`\`\`json\n${JSON.stringify({ kind: 'plan', plan: VALID_PLAN })}\n\`\`\``;
    expect(parseModelOutput(text)).toEqual({ kind: 'plan', plan: VALID_PLAN });
    expect(parseModelOutput('{"kind":"unsupported","reason":"off topic"}')).toEqual({ kind: 'unsupported', reason: 'off topic' });
    expect(() => parseModelOutput('SELECT * FROM customers')).toThrow(LlmPlannerError);
  });

  it('sends validator errors back once and accepts the repaired plan', async () => {
    const broken = { ...VALID_PLAN, metrics: ['reject_pct'], sort: { field: 'reject_pct', direction: 'desc' } };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(completion(JSON.stringify({ kind: 'plan', plan: broken })))
      .mockResolvedValueOnce(completion(JSON.stringify({ kind: 'plan', plan: VALID_PLAN })));

    const result = await makePlanner(fetchMock).plan(QUESTION);

    expect(result).toMatchObject({ kind: 'plan', plan: VALID_PLAN });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const repairMessages = sentBody(fetchMock, 1).messages;
    expect(repairMessages).toHaveLength(4);
    expect(repairMessages[3]?.content).toContain('metric "reject_pct" does not exist');
  });

  it('gives up with bad_output when the repaired plan is still invalid', async () => {
    const broken = { ...VALID_PLAN, dimensions: ['planet'] };
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => completion(JSON.stringify({ kind: 'plan', plan: broken })));
    await expect(makePlanner(fetchMock).plan(QUESTION)).rejects.toMatchObject({ kind: 'bad_output' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 401', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(status(401));
    await expect(makePlanner(fetchMock).plan(QUESTION)).rejects.toMatchObject({ kind: 'unavailable', status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 and then succeeds', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(status(429))
      .mockResolvedValueOnce(completion(JSON.stringify({ kind: 'plan', plan: VALID_PLAN })));
    await expect(makePlanner(fetchMock).plan(QUESTION)).resolves.toMatchObject({ kind: 'plan' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('maps timeouts to the timeout kind', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(makePlanner(fetchMock).plan(QUESTION)).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('FallbackPlanner', () => {
  it('falls back to the mock planner with a reason when the LLM stays rate-limited', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => status(429));
    const planner = new FallbackPlanner(makePlanner(fetchMock), new MockPlanner());

    const result = await planner.plan(QUESTION);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(planner.name).toBe('llm:test/model (fallback: mock)');
    expect(result).toMatchObject({ kind: 'plan', plan: VALID_PLAN, plannedBy: 'mock' });
    expect(result.fallbackReason).toMatch(/rate-limited/);
  });

  it('returns a 503 "busy" error when the LLM fails and the mock cannot answer', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => status(503));
    const planner = new FallbackPlanner(makePlanner(fetchMock), new MockPlanner());
    await expect(planner.plan('Summarise the plot of Hamlet')).rejects.toMatchObject({
      code: 'AI_PROVIDER_ERROR',
      status: 503,
    });
  });
});
