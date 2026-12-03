import type { ColumnMeta, DataRow } from '@cda/shared';
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv, toJson } from './export';

const columns: ColumnMeta[] = [
  { key: 'customer', label: 'Customer', type: 'string' },
  { key: 'total_value', label: 'Total value', type: 'number', format: 'currency' },
];

describe('csvCell', () => {
  it('quotes values containing commas, quotes and newlines', () => {
    expect(csvCell('Sharma, Rao & Co')).toBe('"Sharma, Rao & Co"');
    expect(csvCell('He said "hi"')).toBe('"He said ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it.each(['=HYPERLINK("http://evil")', '+SUM(A1)', '-2+3', '@cmd', '\tTAB'])(
    'neutralises formula injection in %j',
    (value) => {
      expect(csvCell(value).replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('keeps negative numbers numeric and blanks nulls', () => {
    expect(csvCell(-1250.5)).toBe('-1250.5');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
});

describe('toCsv', () => {
  it('writes a header row and one line per row', () => {
    const rows: DataRow[] = [
      { customer: 'Aarav Sharma', total_value: 1500 },
      { customer: '=cmd|"/c calc"!A1', total_value: 99.5 },
    ];
    expect(toCsv(columns, rows)).toBe(
      ['Customer,Total value', 'Aarav Sharma,1500', `"'=cmd|""/c calc""!A1",99.5`].join('\r\n'),
    );
  });
});

describe('toJson', () => {
  it('serialises the question, answer, columns and rows', () => {
    const json = toJson({ question: 'q', answer: 'a', columns, rows: [{ customer: 'X', total_value: 1 }] });
    expect(JSON.parse(json)).toEqual({ question: 'q', answer: 'a', columns, rows: [{ customer: 'X', total_value: 1 }] });
  });
});
