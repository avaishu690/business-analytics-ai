import type { CellValue, ChatResult, ColumnMeta, DataRow } from '@cda/shared';

/** Leading characters that make spreadsheet apps evaluate a cell as a formula. */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/** Escapes one CSV cell and neutralises formula injection in string values. */
export function csvCell(value: CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = FORMULA_TRIGGER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(columns: ColumnMeta[], rows: DataRow[]): string {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((row) => columns.map((c) => csvCell(row[c.key])).join(','));
  return [header, ...body].join('\r\n');
}

export function toJson(result: Pick<ChatResult, 'question' | 'answer' | 'columns' | 'rows'>): string {
  return JSON.stringify(
    { question: result.question, answer: result.answer, columns: result.columns, rows: result.rows },
    null,
    2,
  );
}
