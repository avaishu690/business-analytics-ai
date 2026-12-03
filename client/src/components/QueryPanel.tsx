import type { ChatResult } from '@cda/shared';

export function QueryPanel({ result }: { result: ChatResult }) {
  return (
    <details className="query-panel">
      <summary>Show generated query</summary>
      <dl className="query-meta">
        <dt>Planner</dt>
        <dd>{result.planner}</dd>
        <dt>Dataset</dt>
        <dd>{result.query.dataset}</dd>
      </dl>
      <pre>{result.query.sql}</pre>
      <pre>params: {JSON.stringify(result.query.params)}</pre>
    </details>
  );
}
