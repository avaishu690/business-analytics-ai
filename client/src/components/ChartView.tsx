import { formatCompact, formatValue, type ChartSpec } from '@cda/shared';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const COLORS = [
  '#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2',
  '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#9333ea',
];

const color = (i: number) => COLORS[i % COLORS.length];

export function ChartView({ chart, type }: { chart: ChartSpec; type: 'bar' | 'line' }) {
  const labels = chart.data.map((d) => String(d[chart.xKey] ?? ''));
  const angled = labels.some((l) => l.length > 10) || labels.length > 8;
  const showLegend = chart.series.length > 1;

  const xAxis = (
    <XAxis
      dataKey={chart.xKey}
      interval={0}
      angle={angled ? -35 : 0}
      textAnchor={angled ? 'end' : 'middle'}
      height={angled ? 100 : 30}
      tick={{ fontSize: 12 }}
    />
  );
  const yAxis = (
    <YAxis width={72} tick={{ fontSize: 12 }} tickFormatter={(v: number) => formatCompact(v, chart.format)} />
  );
  const tooltip = (
    <Tooltip formatter={(value: unknown) => formatValue(typeof value === 'number' ? value : null, chart.format)} />
  );
  const grid = <CartesianGrid strokeDasharray="3 3" vertical={false} />;
  const legend = showLegend ? <Legend verticalAlign="top" height={32} /> : null;

  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height="100%">
        {type === 'line' ? (
          <LineChart data={chart.data} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
            {grid}
            {xAxis}
            {yAxis}
            {tooltip}
            {legend}
            {chart.series.map((s, i) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={color(i)}
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        ) : (
          <BarChart data={chart.data} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
            {grid}
            {xAxis}
            {yAxis}
            {tooltip}
            {legend}
            {chart.series.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={color(i)} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
