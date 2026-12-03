export function PlannerBadge({ planner }: { planner: string | undefined }) {
  const isLlm = planner?.startsWith('llm:') ?? false;
  return (
    <span
      className={`badge ${isLlm ? 'badge-llm' : 'badge-mock'}`}
      title={isLlm ? 'Questions are planned by an LLM; the mock planner is used as a fallback.' : 'Deterministic keyword planner (no LLM configured).'}
    >
      AI: {planner ?? '…'}
    </span>
  );
}
