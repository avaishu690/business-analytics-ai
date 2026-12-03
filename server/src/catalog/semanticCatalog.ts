import type { DatasetSummary, ValueFormat } from '@cda/shared';

/**
 * The semantic layer. This file is the ONLY source of SQL fragments in the system: planners pick
 * identifiers from here, and the compiler stitches together the fragments those identifiers map to.
 * User/LLM-provided values never become SQL text; they are always bound as parameters.
 */

export interface JoinDef {
  sql: string;
  /** Joins that must appear before this one (e.g. branch via customer). */
  requires?: string[];
}

export interface DimensionDef {
  label: string;
  sql: string;
  /** May appear in GROUP BY. Filter-only dimensions set this to false. */
  groupable: boolean;
  /** Supports gte/lte comparisons and range filters. */
  orderable: boolean;
  /** Closed set of uppercase values; filter values are normalised and checked against it. */
  allowedValues?: readonly string[];
  /** Regex that every filter value must match when there is no closed set. */
  valuePattern?: RegExp;
  /** Human hint for the value format, used in the LLM prompt. */
  valueHint?: string;
  isTime?: boolean;
  joins?: string[];
}

export interface MetricDef {
  label: string;
  sql: string;
  format: ValueFormat;
  description?: string;
  /** Rates and averages cannot be summed across groups. Defaults to true. */
  additive?: boolean;
  /** Filtering on these dimensions would make the metric meaningless (e.g. status for rates). */
  disallowFiltersOn?: string[];
  joins?: string[];
}

export interface DatasetDef {
  id: string;
  label: string;
  description: string;
  from: string;
  joins: Readonly<Record<string, JoinDef>>;
  dimensions: Readonly<Record<string, DimensionDef>>;
  metrics: Readonly<Record<string, MetricDef>>;
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const NAME_PATTERN = /^[A-Za-z0-9 .&'-]{1,80}$/;

const SEGMENTS = ['RETAIL', 'SME', 'CORPORATE'] as const;
const REGIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;

const month = (column: string): DimensionDef => ({
  label: 'Month',
  sql: `strftime('%Y-%m', ${column})`,
  groupable: true,
  orderable: true,
  valuePattern: MONTH_PATTERN,
  valueHint: 'YYYY-MM',
  isTime: true,
});

const date = (column: string, groupable: boolean): DimensionDef => ({
  label: 'Date',
  sql: column,
  groupable,
  orderable: true,
  valuePattern: DATE_PATTERN,
  valueHint: 'YYYY-MM-DD',
  isTime: true,
});

const branchName = (joins: string[]): DimensionDef => ({
  label: 'Branch',
  sql: 'b.name',
  groupable: true,
  orderable: false,
  valuePattern: NAME_PATTERN,
  valueHint: 'exact branch name, e.g. "Mumbai Fort"',
  joins,
});

const region = (joins: string[]): DimensionDef => ({
  label: 'Region',
  sql: 'b.region',
  groupable: true,
  orderable: false,
  allowedValues: REGIONS,
  joins,
});

const city = (joins: string[]): DimensionDef => ({
  label: 'City',
  sql: 'b.city',
  groupable: true,
  orderable: false,
  valuePattern: NAME_PATTERN,
  valueHint: 'city name, e.g. "Pune"',
  joins,
});

const statusCount = (status: string) => `SUM(CASE WHEN a.status = '${status}' THEN 1 ELSE 0 END)`;
const decidedCount = `SUM(CASE WHEN a.status IN ('APPROVED', 'REJECTED') THEN 1 ELSE 0 END)`;
const rate = (status: string) => `ROUND(100.0 * ${statusCount(status)} / NULLIF(${decidedCount}, 0), 2)`;

const onboarding: DatasetDef = {
  id: 'onboarding',
  label: 'Onboarding applications',
  description: 'Account/product onboarding applications with status, product, channel and branch.',
  from: 'onboarding_applications a',
  joins: {
    branch: { sql: 'JOIN branches b ON b.id = a.branch_id' },
  },
  dimensions: {
    month: month('a.submitted_at'),
    date: date('a.submitted_at', false),
    segment: { label: 'Customer segment', sql: 'a.segment', groupable: true, orderable: false, allowedValues: SEGMENTS },
    product: {
      label: 'Product',
      sql: 'a.product',
      groupable: true,
      orderable: false,
      allowedValues: ['SAVINGS', 'CURRENT', 'LOAN', 'CARD'],
    },
    channel: {
      label: 'Channel',
      sql: 'a.channel',
      groupable: true,
      orderable: false,
      allowedValues: ['ONLINE', 'BRANCH', 'PARTNER'],
    },
    status: {
      label: 'Status',
      sql: 'a.status',
      groupable: true,
      orderable: false,
      allowedValues: ['APPROVED', 'REJECTED', 'PENDING'],
    },
    rejection_reason: {
      label: 'Rejection reason',
      sql: 'a.rejection_reason',
      groupable: true,
      orderable: false,
      allowedValues: ['KYC_INCOMPLETE', 'LOW_CREDIT_SCORE', 'DOCUMENT_MISMATCH', 'AML_FLAG', 'INCOME_NOT_VERIFIED'],
    },
    branch: branchName(['branch']),
    region: region(['branch']),
  },
  metrics: {
    application_count: { label: 'Applications', sql: 'COUNT(*)', format: 'number' },
    approved_count: { label: 'Approved applications', sql: statusCount('APPROVED'), format: 'number' },
    rejected_count: { label: 'Rejected applications', sql: statusCount('REJECTED'), format: 'number' },
    rejection_rate: {
      label: 'Rejection rate',
      sql: rate('REJECTED'),
      format: 'percent',
      description: 'Rejected / decided (approved + rejected) applications; pending excluded.',
      additive: false,
      disallowFiltersOn: ['status', 'rejection_reason'],
    },
    approval_rate: {
      label: 'Approval rate',
      sql: rate('APPROVED'),
      format: 'percent',
      description: 'Approved / decided (approved + rejected) applications; pending excluded.',
      additive: false,
      disallowFiltersOn: ['status', 'rejection_reason'],
    },
  },
};

const transactions: DatasetDef = {
  id: 'transactions',
  label: 'Transactions',
  description: 'Customer transactions in INR with type, channel and date.',
  from: 'transactions t',
  joins: {
    customer: { sql: 'JOIN customers c ON c.id = t.customer_id' },
    branch: { sql: 'JOIN branches b ON b.id = c.branch_id', requires: ['customer'] },
  },
  dimensions: {
    month: month('t.txn_date'),
    date: date('t.txn_date', true),
    customer: {
      label: 'Customer',
      sql: 'c.name',
      groupable: true,
      orderable: false,
      valuePattern: NAME_PATTERN,
      valueHint: 'exact customer name',
      joins: ['customer'],
    },
    segment: {
      label: 'Customer segment',
      sql: 'c.segment',
      groupable: true,
      orderable: false,
      allowedValues: SEGMENTS,
      joins: ['customer'],
    },
    type: { label: 'Type', sql: 't.type', groupable: true, orderable: false, allowedValues: ['CREDIT', 'DEBIT'] },
    channel: {
      label: 'Channel',
      sql: 't.channel',
      groupable: true,
      orderable: false,
      allowedValues: ['ONLINE', 'BRANCH', 'ATM', 'UPI'],
    },
    branch: branchName(['branch']),
    region: region(['branch']),
  },
  metrics: {
    total_value: { label: 'Total transaction value', sql: 'ROUND(SUM(t.amount), 2)', format: 'currency' },
    transaction_count: { label: 'Transactions', sql: 'COUNT(*)', format: 'number' },
    avg_value: {
      label: 'Average transaction value',
      sql: 'ROUND(AVG(t.amount), 2)',
      format: 'currency',
      additive: false,
    },
  },
};

const customers: DatasetDef = {
  id: 'customers',
  label: 'Customers',
  description: 'Bank customers with segment, home branch and creation date.',
  from: 'customers c',
  joins: {
    branch: { sql: 'JOIN branches b ON b.id = c.branch_id' },
  },
  dimensions: {
    month: { ...month('c.created_at'), label: 'Month created' },
    segment: { label: 'Customer segment', sql: 'c.segment', groupable: true, orderable: false, allowedValues: SEGMENTS },
    branch: branchName(['branch']),
    region: region(['branch']),
    city: city(['branch']),
  },
  metrics: {
    customer_count: { label: 'Customers', sql: 'COUNT(*)', format: 'number' },
  },
};

const branches: DatasetDef = {
  id: 'branches',
  label: 'Branches',
  description: 'Bank branches with city and region.',
  from: 'branches b',
  joins: {},
  dimensions: {
    region: region([]),
    city: city([]),
  },
  metrics: {
    branch_count: { label: 'Branches', sql: 'COUNT(*)', format: 'number' },
  },
};

export const CATALOG: Readonly<Record<string, DatasetDef>> = Object.freeze({
  onboarding,
  transactions,
  customers,
  branches,
});

export const EXAMPLE_QUESTIONS = [
  'Show monthly onboarding applications by customer segment',
  'Which branches have the highest rejection rate?',
  'Compare retail and SME onboarding volumes',
  'Show the top five customers by transaction value',
  'What is the overall approval rate?',
  'Monthly transaction value by channel',
  'Customers by region',
  'Top rejection reasons',
] as const;

// Own-property lookups only, so identifiers like "constructor" or "__proto__" never resolve.
function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export const getDataset = (id: string) => own(CATALOG, id);
export const getDimension = (dataset: DatasetDef, id: string) => own(dataset.dimensions, id);
export const getMetric = (dataset: DatasetDef, id: string) => own(dataset.metrics, id);
export const getJoin = (dataset: DatasetDef, id: string) => own(dataset.joins, id);

export function summarizeCatalog(): DatasetSummary[] {
  return Object.values(CATALOG).map((ds) => ({
    id: ds.id,
    label: ds.label,
    description: ds.description,
    metrics: Object.entries(ds.metrics).map(([id, m]) => ({ id, label: m.label, format: m.format })),
    dimensions: Object.entries(ds.dimensions).map(([id, d]) => ({
      id,
      label: d.label,
      groupable: d.groupable,
      ...(d.allowedValues ? { allowedValues: [...d.allowedValues] } : {}),
    })),
  }));
}
