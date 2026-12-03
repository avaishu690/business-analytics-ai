import type { ChatResult } from '@cda/shared';
import { useEffect, useState, type RefObject } from 'react';
import { copyNodeAsPng, copyText } from '../utils/clipboard';
import { toCsv, toJson } from '../utils/export';

type Status = { kind: 'success' | 'error'; text: string } | null;

interface CopyMenuProps {
  result: ChatResult;
  visualRef: RefObject<HTMLDivElement | null>;
  canCopyVisual: boolean;
}

export function CopyMenu({ result, visualRef, canCopyVisual }: CopyMenuProps) {
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 2_500);
    return () => clearTimeout(timer);
  }, [status]);

  const run = async (action: () => Promise<string>) => {
    try {
      setStatus({ kind: 'success', text: await action() });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Copy failed.' });
    }
  };

  const copyVisual = async () => {
    const node = visualRef.current;
    if (!node) throw new Error('Nothing to capture.');
    const outcome = await copyNodeAsPng(node, `analysis-${Date.now()}.png`);
    return outcome === 'copied' ? 'Visual copied as PNG' : 'PNG downloaded (image clipboard unavailable)';
  };

  return (
    <div className="copy-menu">
      <button type="button" className="button small" onClick={() => run(async () => (await copyText(result.answer), 'Answer copied'))}>
        Copy answer
      </button>
      <button
        type="button"
        className="button small"
        disabled={result.rows.length === 0}
        onClick={() => run(async () => (await copyText(toCsv(result.columns, result.rows)), 'CSV copied'))}
      >
        Copy CSV
      </button>
      <button type="button" className="button small" onClick={() => run(async () => (await copyText(toJson(result)), 'JSON copied'))}>
        Copy JSON
      </button>
      <button type="button" className="button small" disabled={!canCopyVisual} onClick={() => run(copyVisual)}>
        Copy visual
      </button>
      {status && (
        <span className={`copy-status ${status.kind}`} role="status">
          {status.text}
        </span>
      )}
    </div>
  );
}
