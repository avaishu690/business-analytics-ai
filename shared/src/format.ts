import type { CellValue, ValueFormat } from './api';

const currencyFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const numberFormatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export const EMPTY_VALUE = '—';

export function formatValue(value: CellValue | undefined, format: ValueFormat = 'number'): string {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE;
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return EMPTY_VALUE;
  switch (format) {
    case 'currency':
      return currencyFormatter.format(value);
    case 'percent':
      return `${value.toFixed(2)}%`;
    default:
      return numberFormatter.format(value);
  }
}

const COMPACT_STEPS: [number, string][] = [
  [1e7, 'Cr'],
  [1e5, 'L'],
  [1e3, 'K'],
];

/** Compact Indian notation for chart axes, e.g. ₹1.2Cr, ₹45L, 3.4K. */
export function formatCompact(value: number, format: ValueFormat = 'number'): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE;
  if (format === 'percent') return `${Number(value.toFixed(1))}%`;
  const prefix = format === 'currency' ? '₹' : '';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  for (const [step, suffix] of COMPACT_STEPS) {
    if (abs >= step) return `${sign}${prefix}${Number((abs / step).toFixed(1))}${suffix}`;
  }
  return `${sign}${prefix}${Number(abs.toFixed(2))}`;
}
