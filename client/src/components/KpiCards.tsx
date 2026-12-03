import { formatValue, type Kpi } from '@cda/shared';

export function KpiCards({ kpis }: { kpis: Kpi[] }) {
  return (
    <div className="kpi-grid">
      {kpis.map((kpi) => (
        <div key={kpi.key} className="kpi-card">
          <div className="kpi-label">{kpi.label}</div>
          <div className="kpi-value">{formatValue(kpi.value, kpi.format)}</div>
        </div>
      ))}
    </div>
  );
}
