import type { ApiError } from '@cda/shared';

const TITLES: Partial<Record<ApiError['code'], string>> = {
  UNSUPPORTED_QUESTION: "I can't answer that",
  INVALID_PLAN: 'That question could not be turned into a safe query',
  VALIDATION_ERROR: 'Please check your question',
  RATE_LIMITED: 'Slow down a little',
  AI_PROVIDER_ERROR: 'The AI planner had a problem',
  NETWORK_ERROR: 'Cannot reach the server',
};

export function ErrorBubble({ error, onAsk }: { error: ApiError; onAsk: (question: string) => void }) {
  return (
    <div className="error-content">
      <strong className="error-title">{TITLES[error.code] ?? 'Something went wrong'}</strong>
      <p>{error.message}</p>
      {error.details && error.details.length > 0 && (
        <ul className="error-details">
          {error.details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      )}
      {error.suggestions && error.suggestions.length > 0 && (
        <div className="error-suggestions">
          <span>Try one of these:</span>
          <div className="chips inline">
            {error.suggestions.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => onAsk(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      <span className="error-code">{error.code}</span>
    </div>
  );
}
