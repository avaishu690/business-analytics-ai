import { describe, expect, it } from 'vitest';
import { formatCompact, formatValue } from './format';

describe('formatValue', () => {
  it('formats INR currency with Indian digit grouping', () => {
    expect(formatValue(1234567.5, 'currency')).toBe('₹12,34,567.5');
  });

  it('formats percentages with two decimals', () => {
    expect(formatValue(34.9666, 'percent')).toBe('34.97%');
  });

  it('formats plain numbers and passes strings through', () => {
    expect(formatValue(1500)).toBe('1,500');
    expect(formatValue('RETAIL')).toBe('RETAIL');
  });

  it('renders missing values as a dash', () => {
    expect(formatValue(null)).toBe('—');
    expect(formatValue(undefined, 'currency')).toBe('—');
    expect(formatValue(Number.NaN)).toBe('—');
  });
});

describe('formatCompact', () => {
  it('uses K / L / Cr suffixes', () => {
    expect(formatCompact(2_500, 'currency')).toBe('₹2.5K');
    expect(formatCompact(4_50_000, 'currency')).toBe('₹4.5L');
    expect(formatCompact(1_20_00_000, 'currency')).toBe('₹1.2Cr');
    expect(formatCompact(950)).toBe('950');
    expect(formatCompact(12.345, 'percent')).toBe('12.3%');
  });
});
