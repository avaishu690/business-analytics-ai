import {
  formatValue,
  type CellValue,
  type ChartSpec,
  type ChatResult,
  type ColumnMeta,
  type DataRow,
  type Kpi,
  type Visualization,
} from '@cda/shared';
import { getDataset, getDimension } from '../catalog/semanticCatalog';
import type { ValidatedPlan } from './planValidator';
import type { CompiledColumn, CompiledQuery } from './sqlCompiler';

export const MAX_SERIES = 12;
const NONE_LABEL = '(none)';
const OP_SYMBOLS = { eq: '=', neq: '≠', in: 'in', gte: '≥', lte: '≤' } as const;

export interface FormatInput {
  question: string;
  plan: ValidatedPlan;
  query: CompiledQuery;
  rows: DataRow[];
  truncated: boolean;
  planner: string;
  notice?: string;
}

const toNumber = (value: CellValue | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const label = (value: CellValue | undefined): string =>
  value === null || value === undefined || value === '' ? NONE_LABEL : String(value);

const fmt = (value: CellValue | undefined, column: CompiledColumn) => formatValue(value ?? null, column.format);

function chooseVisualization(plan: ValidatedPlan, rowCount: number, hasTime: boolean): Visualization {
  if (rowCount === 0) return 'text';
  const hasDimensions = plan.dimensions.length > 0;
  const requested = plan.visualization;
  if (requested === 'table' || requested === 'text') return requested;
  if (requested === 'kpi' && !hasDimensions) return 'kpi';
  if ((requested === 'bar' || requested === 'line') && hasDimensions) return requested;
  if (!hasDimensions) return 'kpi';
  return hasTime ? 'line' : 'bar';
}

function filterSuffix(plan: ValidatedPlan): string {
  const dataset = getDataset(plan.dataset);
  if (!dataset || plan.filters.length === 0) return '';
  const parts = plan.filters.map((f) => {
    const name = getDimension(dataset, f.field)?.label ?? f.field;
    const value = Array.isArray(f.value) ? f.value.join(', ') : f.value;
    return `${name} ${OP_SYMBOLS[f.op]} ${value}`;
  });
  return ` (filtered by ${parts.join('; ')})`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

interface Pivot {
  chart: ChartSpec;
  seriesTotals: { label: string; total: number }[];
  droppedSeries: number;
}

function pivot(rows: DataRow[], xDim: CompiledColumn, seriesDim: CompiledColumn, metric: CompiledColumn): Pivot {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = label(row[seriesDim.key]);
    totals.set(key, (totals.get(key) ?? 0) + (toNumber(row[metric.key]) ?? 0));
  }
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const kept = ranked.slice(0, MAX_SERIES);
  const keyFor = new Map(kept.map(([name], i) => [name, `s${i}`]));

  const byX = new Map<string, DataRow>();
  for (const row of rows) {
    const x = label(row[xDim.key]);
    const seriesKey = keyFor.get(label(row[seriesDim.key]));
    if (!seriesKey) continue;
    const point = byX.get(x) ?? { [xDim.key]: x };
    point[seriesKey] = toNumber(row[metric.key]);
    byX.set(x, point);
  }

  return {
    chart: {
      type: 'bar',
      xKey: xDim.key,
      xLabel: xDim.label,
      series: kept.map(([name], i) => ({ key: `s${i}`, label: name })),
      format: metric.format ?? 'number',
      data: [...byX.values()],
    },
    seriesTotals: ranked.map(([name, total]) => ({ label: name, total })),
    droppedSeries: Math.max(0, ranked.length - MAX_SERIES),
  };
}

function kpiAnswer(metrics: CompiledColumn[], row: DataRow, suffix: string): string {
  const [only] = metrics;
  if (metrics.length === 1 && only) return `${only.label} is ${fmt(row[only.key], only)}${suffix}.`;
  return `${metrics.map((m) => `${m.label}: ${fmt(row[m.key], m)}`).join('; ')}${suffix}.`;
}

function timeSeriesAnswer(rows: DataRow[], x: CompiledColumn, metric: CompiledColumn, suffix: string): string {
  const points = rows
    .map((r) => ({ x: label(r[x.key]), v: toNumber(r[metric.key]) }))
    .filter((p): p is { x: string; v: number } => p.v !== null);
  if (points.length === 0) return `No ${metric.label.toLowerCase()} values found${suffix}.`;
  const peak = points.reduce((a, b) => (b.v > a.v ? b : a));
  const low = points.reduce((a, b) => (b.v < a.v ? b : a));
  const periods = `${points.length} ${x.label.toLowerCase().startsWith('month') ? 'months' : 'periods'}`;
  if (metric.additive === false) {
    return `${metric.label} ranged from ${fmt(low.v, metric)} (${low.x}) to ${fmt(peak.v, metric)} (${peak.x}) across ${periods}${suffix}.`;
  }
  const total = points.reduce((sum, p) => sum + p.v, 0);
  return `${metric.label} peaked in ${peak.x} at ${fmt(peak.v, metric)}. Total across ${periods}: ${fmt(total, metric)}${suffix}.`;
}

function rankingAnswer(
  rows: DataRow[],
  dim: CompiledColumn,
  metric: CompiledColumn,
  plan: ValidatedPlan,
  suffix: string,
): string {
  const entries = rows.map((r) => ({ name: label(r[dim.key]), value: r[metric.key] }));
  const describe = (e: { name: string; value: CellValue | undefined }) => `${e.name} (${fmt(e.value, metric)})`;
  const ascending = plan.sort?.field === metric.key && plan.sort.direction === 'asc';
  const [first, second] = entries;
  if (!first) return `No matching data found${suffix}.`;

  if (!plan.limitIsDefault && entries.length > 1) {
    return `${ascending ? 'Bottom' : 'Top'} ${entries.length} by ${metric.label.toLowerCase()}: ${list(entries.map(describe))}${suffix}.`;
  }
  if (entries.length === 1) return `${first.name}: ${fmt(first.value, metric)} ${metric.label.toLowerCase()}${suffix}.`;

  if (entries.length === 2 && second) {
    const a = toNumber(first.value);
    const b = toNumber(second.value);
    let comparison = '';
    if (a !== null && b !== null) {
      if (metric.format === 'percent') comparison = ` — a gap of ${Math.abs(a - b).toFixed(2)} percentage points`;
      else if (b !== 0) comparison = ` — ${first.name} is ${(a / b).toFixed(1)}× ${second.name}`;
    }
    return `${metric.label}: ${first.name} ${fmt(first.value, metric)} vs ${second.name} ${fmt(second.value, metric)}${comparison}${suffix}.`;
  }

  const rest = entries.slice(1, 3).map(describe);
  return `${first.name} ranks ${ascending ? 'lowest' : 'highest'} for ${metric.label.toLowerCase()} at ${fmt(first.value, metric)}, followed by ${list(rest)}${suffix}.`;
}

function pivotAnswer(rows: DataRow[], xDim: CompiledColumn, seriesDim: CompiledColumn, metric: CompiledColumn, p: Pivot, suffix: string): string {
  const intro = `${metric.label} by ${xDim.label.toLowerCase()} and ${seriesDim.label.toLowerCase()}`;
  let peak: { row: DataRow; v: number } | undefined;
  for (const row of rows) {
    const v = toNumber(row[metric.key]);
    if (v !== null && (!peak || v > peak.v)) peak = { row, v };
  }
  const parts = [`${intro}${suffix}.`];
  const leader = p.seriesTotals[0];
  if (metric.additive !== false && leader) {
    parts.push(`${leader.label} leads overall with ${fmt(leader.total, metric)}.`);
  }
  if (peak) {
    parts.push(
      `The highest single value is ${label(peak.row[seriesDim.key])} in ${label(peak.row[xDim.key])} at ${fmt(peak.v, metric)}.`,
    );
  }
  if (p.droppedSeries > 0) parts.push(`The chart shows the top ${MAX_SERIES} ${seriesDim.label.toLowerCase()} values.`);
  return parts.join(' ');
}

/** Builds the API result. Answer text is derived from the returned rows, never from the LLM. */
export function formatResult(input: FormatInput): ChatResult {
  const { plan, query, rows } = input;
  const dims = query.columns.filter((c) => c.kind === 'dimension');
  const metrics = query.columns.filter((c) => c.kind === 'metric');
  const sortMetric = metrics.find((m) => m.key === plan.sort?.field);
  const primary = sortMetric ?? metrics[0];
  const timeDim = dims.find((d) => d.isTime);
  const suffix = filterSuffix(plan);

  const columns: ColumnMeta[] = query.columns.map((c) => ({
    key: c.key,
    label: c.label,
    type: c.kind === 'metric' ? 'number' : 'string',
    ...(c.format ? { format: c.format } : {}),
  }));

  const visualization = chooseVisualization(plan, rows.length, Boolean(timeDim));
  const chartType = visualization === 'bar' || visualization === 'line' ? visualization : timeDim ? 'line' : 'bar';

  let answer = `No matching data found${suffix}.`;
  let kpis: Kpi[] | undefined;
  let chart: ChartSpec | undefined;
  const firstRow = rows[0];

  if (firstRow && primary) {
    const [dimA, dimB] = dims;
    if (!dimA) {
      kpis = metrics.map((m) => ({ key: m.key, label: m.label, value: toNumber(firstRow[m.key]), format: m.format ?? 'number' }));
      answer = kpiAnswer(metrics, firstRow, suffix);
    } else if (!dimB) {
      const sameFormat = metrics.filter((m) => m.format === primary.format);
      chart = {
        type: chartType,
        xKey: dimA.key,
        xLabel: dimA.label,
        series: sameFormat.map((m) => ({ key: m.key, label: m.label })),
        format: primary.format ?? 'number',
        data: rows.map((r) => ({ ...r, [dimA.key]: label(r[dimA.key]) })),
      };
      const sortedByDimension = plan.sort !== undefined && plan.sort.field === dimA.key;
      answer = dimA.isTime
        ? timeSeriesAnswer(rows, dimA, primary, suffix)
        : sortedByDimension
          ? `Showing ${primary.label.toLowerCase()} for ${rows.length} ${dimA.label.toLowerCase()} values${suffix}.`
          : rankingAnswer(rows, dimA, primary, plan, suffix);
    } else {
      const xDim = timeDim ?? dimA;
      const seriesDim = xDim === dimA ? dimB : dimA;
      const p = pivot(rows, xDim, seriesDim, primary);
      chart = { ...p.chart, type: chartType };
      answer = pivotAnswer(rows, xDim, seriesDim, primary, p, suffix);
    }
  }

  return {
    question: input.question,
    answer,
    visualization,
    columns,
    rows,
    ...(kpis ? { kpis } : {}),
    ...(chart ? { chart } : {}),
    query: { dataset: plan.dataset, sql: query.sql, params: query.params },
    truncated: input.truncated,
    planner: input.planner,
    ...(input.notice ? { notice: input.notice } : {}),
  };
}
