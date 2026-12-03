export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNSUPPORTED_QUESTION',
  'INVALID_PLAN',
  'QUERY_FAILED',
  'AI_PROVIDER_ERROR',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  /** Client-only: the API could not be reached or returned a non-JSON body. */
  'NETWORK_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ResponseMeta {
  requestId: string;
  durationMs: number;
}

export interface ApiError {
  code: ErrorCode;
  message: string;
  suggestions?: string[];
  details?: string[];
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ResponseMeta;
}

export interface ApiFailure {
  success: false;
  error: ApiError;
  meta: ResponseMeta;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export const VALUE_FORMATS = ['number', 'currency', 'percent'] as const;
export type ValueFormat = (typeof VALUE_FORMATS)[number];

export const VISUALIZATIONS = ['text', 'table', 'kpi', 'bar', 'line'] as const;
export type Visualization = (typeof VISUALIZATIONS)[number];

export type CellValue = string | number | null;
export type DataRow = Record<string, CellValue>;

export interface ColumnMeta {
  key: string;
  label: string;
  type: 'string' | 'number';
  format?: ValueFormat;
}

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  format: ValueFormat;
}

export interface ChartSeries {
  key: string;
  label: string;
}

export interface ChartSpec {
  type: 'bar' | 'line';
  xKey: string;
  xLabel: string;
  series: ChartSeries[];
  format: ValueFormat;
  data: DataRow[];
}

export type QueryParam = string | number;

export interface QueryInfo {
  dataset: string;
  sql: string;
  params: QueryParam[];
}

export interface ChatRequest {
  question: string;
}

export interface ChatResult {
  question: string;
  answer: string;
  visualization: Visualization;
  columns: ColumnMeta[];
  rows: DataRow[];
  kpis?: Kpi[];
  chart?: ChartSpec;
  query: QueryInfo;
  truncated: boolean;
  planner: string;
  notice?: string;
}

export interface DatasetFieldSummary {
  id: string;
  label: string;
}

export interface DatasetSummary {
  id: string;
  label: string;
  description: string;
  metrics: (DatasetFieldSummary & { format: ValueFormat })[];
  dimensions: (DatasetFieldSummary & { groupable: boolean; allowedValues?: string[] })[];
}

export interface DatasetsResponse {
  datasets: DatasetSummary[];
  exampleQuestions: string[];
  planner: string;
}

export interface HealthResponse {
  status: 'ok';
  database: 'ok';
  planner: string;
}
