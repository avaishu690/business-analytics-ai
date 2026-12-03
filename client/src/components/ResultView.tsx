import type { ChatResult } from '@cda/shared';
import { useRef, useState } from 'react';
import { ChartView } from './ChartView';
import { CopyMenu } from './CopyMenu';
import { DataTable } from './DataTable';
import { KpiCards } from './KpiCards';
import { QueryPanel } from './QueryPanel';

type View = 'kpi' | 'bar' | 'line' | 'table';

const VIEW_LABELS: Record<View, string> = { kpi: 'KPI', bar: 'Bar chart', line: 'Line chart', table: 'Table' };

function availableViews(result: ChatResult): View[] {
  if (result.rows.length === 0) return [];
  const views: View[] = [];
  if (result.kpis?.length) views.push('kpi');
  if (result.chart) views.push('bar', 'line');
  views.push('table');
  return views;
}

export function ResultView({ result }: { result: ChatResult }) {
  const views = availableViews(result);
  const initial = views.find((v) => v === result.visualization) ?? null;
  const [view, setView] = useState<View | null>(initial);
  const visualRef = useRef<HTMLDivElement>(null);

  return (
    <div className="result">
      {result.notice && (
        <div className="notice" role="note">
          {result.notice}
        </div>
      )}
      <p className="answer">{result.answer}</p>

      {views.length > 0 && (
        <div className="result-toolbar">
          <div className="tabs" role="tablist">
            {views.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                className={`tab ${view === v ? 'active' : ''}`}
                onClick={() => setView(v)}
              >
                {VIEW_LABELS[v]}
              </button>
            ))}
          </div>
          <CopyMenu result={result} visualRef={visualRef} canCopyVisual={view !== null} />
        </div>
      )}

      {view && (
        <div className="visual" ref={visualRef}>
          {view === 'kpi' && result.kpis && <KpiCards kpis={result.kpis} />}
          {(view === 'bar' || view === 'line') && result.chart && <ChartView chart={result.chart} type={view} />}
          {view === 'table' && <DataTable columns={result.columns} rows={result.rows} />}
        </div>
      )}

      {result.truncated && (
        <p className="truncated-note">Showing the first {result.rows.length} rows; more data matched this question.</p>
      )}
      {views.length === 0 && <CopyMenu result={result} visualRef={visualRef} canCopyVisual={false} />}
      <QueryPanel result={result} />
    </div>
  );
}
