import type { PlanFilter, QueryPlan, Visualization } from '@cda/shared';
import { getDataset, getDimension } from '../catalog/semanticCatalog';
import type { PlannerResult, QueryPlanner } from './types';

const WRITE_INTENT =
  /\b(delete|drop|update|insert|alter|truncate|create|replace|grant|revoke|attach|detach|pragma|vacuum|remove|modify|wipe|erase|overwrite)\b/i;

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, fifty: 50, hundred: 100,
};

type DatasetId = 'onboarding' | 'transactions' | 'customers' | 'branches';

const DATASET_RULES: [DatasetId, RegExp][] = [
  ['onboarding', /\b(onboard\w*|applications?|applied|applicants?|approv\w*|reject\w*|kyc)\b/],
  ['transactions', /\b(transactions?|txns?|spend\w*|payments?|transfers?|debits?|credits?|upi|atm|deposits?|withdrawals?)\b/],
  ['customers', /\b(customers?|clients?)\b/],
  ['branches', /\b(branch|branches)\b/],
];

/** Dimension keywords, in the order they should be considered. */
const DIMENSION_RULES: [string, RegExp][] = [
  ['month', /\b(monthly|per month|by month|each month|month[- ]wise|month on month|over time|trend\w*|over the year)\b/],
  ['date', /\b(daily|per day|by day|day[- ]wise)\b/],
  ['segment', /\bsegments?\b/],
  ['branch', /\b(branch|branches)\b/],
  ['region', /\b(regions?|regional)\b/],
  ['city', /\b(city|cities)\b/],
  ['product', /\bproducts?\b/],
  ['channel', /\bchannels?\b/],
  ['status', /\bstatus(es)?\b/],
  ['rejection_reason', /\breasons?\b/],
  ['type', /\b(types?|credit vs debit|credits and debits|debits and credits)\b/],
  // Grouping by customer needs ranking/grouping words ("top 5 customers", "by customer"),
  // so "SME customers" stays a filter.
  [
    'customer',
    /\b(top|bottom|by|per|each|which|best|biggest|largest|leading)(\s+\w+){0,2}\s+(customers?|clients?)\b|\b(customers?|clients?)\s+(by|ranked)\b/,
  ],
];

/** Recognised filter values: [field, value, pattern]. */
const VALUE_RULES: [string, string, RegExp][] = [
  ['segment', 'RETAIL', /\bretail\b/],
  ['segment', 'SME', /\bsmes?\b/],
  ['segment', 'CORPORATE', /\bcorporates?\b/],
  ['product', 'SAVINGS', /\bsavings\b/],
  ['product', 'LOAN', /\bloans?\b/],
  ['product', 'CARD', /\b(credit )?cards?\b/],
  ['region', 'NORTH', /\bnorth(ern)?\b/],
  ['region', 'SOUTH', /\bsouth(ern)?\b/],
  ['region', 'EAST', /\beast(ern)?\b/],
  ['region', 'WEST', /\bwest(ern)?\b/],
  ['channel', 'UPI', /\bupi\b/],
  ['channel', 'ATM', /\batm\b/],
  ['channel', 'PARTNER', /\bpartners?\b/],
];

function detectDataset(q: string): DatasetId | undefined {
  const matches = DATASET_RULES.filter(([, re]) => re.test(q)).map(([id]) => id);
  if (matches.includes('onboarding')) return 'onboarding';
  if (matches.includes('transactions')) return 'transactions';
  // "how many branches" is about branches; "customers per branch" is about customers.
  if (matches.includes('customers')) return 'customers';
  if (matches.includes('branches')) return 'branches';
  if (/\b(transaction value|money|amount|inr|rupees?|₹)\b/.test(q)) return 'transactions';
  return undefined;
}

function detectMetric(dataset: DatasetId, q: string): string {
  switch (dataset) {
    case 'onboarding':
      if (/\breasons?\b/.test(q) && /\breject/.test(q)) return 'rejected_count';
      if (/\breject\w* (rate|ratio|percentage|%)|\brejection\b/.test(q)) return 'rejection_rate';
      if (/\bapprov\w* (rate|ratio|percentage|%)/.test(q)) return 'approval_rate';
      if (/\b(rejected|rejections)\b/.test(q)) return 'rejected_count';
      if (/\b(approved|approvals)\b/.test(q)) return 'approved_count';
      return 'application_count';
    case 'transactions':
      if (/\b(average|avg|mean)\b/.test(q)) return 'avg_value';
      if (/\b(count|number of|how many)\b/.test(q)) return 'transaction_count';
      return 'total_value';
    case 'customers':
      return 'customer_count';
    case 'branches':
      return 'branch_count';
  }
}

function detectLimit(q: string): { limit: number; direction: 'asc' | 'desc' } | undefined {
  const match = /\b(top|bottom|best|worst|first|last)\s+(\d{1,3}|[a-z]+)\b/.exec(q);
  if (!match?.[1] || !match[2]) return undefined;
  const n = /^\d+$/.test(match[2]) ? Number(match[2]) : NUMBER_WORDS[match[2]];
  if (!n || n < 1) return undefined;
  return { limit: n, direction: /bottom|worst|last/.test(match[1]) ? 'asc' : 'desc' };
}

function detectVisualization(q: string, hasDimensions: boolean): Visualization | undefined {
  if (/\b(table|tabular|list)\b/.test(q)) return 'table';
  if (/\bline (chart|graph)\b/.test(q)) return 'line';
  if (/\b(bar (chart|graph)|compare|comparison|versus|vs\.?)\b/.test(q) && hasDimensions) return 'bar';
  if (/\b(kpi|overall|total)\b/.test(q) && !hasDimensions) return 'kpi';
  return undefined;
}

/** Deterministic keyword planner used when no LLM is configured, and as the LLM fallback. */
export class MockPlanner implements QueryPlanner {
  readonly name = 'mock';

  async plan(question: string): Promise<PlannerResult> {
    const q = question.toLowerCase().replace(/\s+/g, ' ').trim();

    if (WRITE_INTENT.test(q)) {
      return {
        kind: 'unsupported',
        reason: 'I can only read and analyse data. Requests to change or delete data are not allowed.',
        plannedBy: this.name,
      };
    }

    const datasetId = detectDataset(q);
    const dataset = datasetId ? getDataset(datasetId) : undefined;
    if (!datasetId || !dataset) {
      return {
        kind: 'unsupported',
        reason:
          'I can answer questions about onboarding applications, transactions, customers and branches. Try one of the suggestions below.',
        plannedBy: this.name,
      };
    }

    const metric = detectMetric(datasetId, q);
    const values = new Map<string, string[]>();
    for (const [field, value, re] of VALUE_RULES) {
      if (re.test(q) && getDimension(dataset, field)) values.set(field, [...(values.get(field) ?? []), value]);
    }

    const dimensions: string[] = [];
    for (const [id, re] of DIMENSION_RULES) {
      if (dimensions.length >= 2) break;
      const dim = getDimension(dataset, id);
      if (!dim?.groupable || !re.test(q)) continue;
      // "customers" names the customers dataset itself; it is only a grouping in transactions.
      if (id === 'customer' && datasetId !== 'transactions') continue;
      if (id === 'branch' && datasetId === 'branches') continue;
      dimensions.push(id);
    }
    // Comparing several values of a field ("retail and SME") means grouping by that field.
    for (const [field, fieldValues] of values) {
      if (fieldValues.length > 1 && !dimensions.includes(field) && dimensions.length < 2) dimensions.push(field);
    }

    const filters: PlanFilter[] = [];
    for (const [field, fieldValues] of values) {
      const [single] = fieldValues;
      if (fieldValues.length > 1) filters.push({ field, op: 'in', value: fieldValues });
      else if (single) filters.push({ field, op: 'eq', value: single });
    }
    if (dimensions.includes('rejection_reason') && metric !== 'rejection_rate' && metric !== 'approval_rate') {
      filters.push({ field: 'status', op: 'eq', value: 'REJECTED' });
    }
    const year = /\b(?:in|during|for|of)?\s*(20\d{2})\b/.exec(q)?.[1];
    if (year && getDimension(dataset, 'month')) {
      filters.push({ field: 'month', op: 'gte', value: `${year}-01` }, { field: 'month', op: 'lte', value: `${year}-12` });
    }

    const plan: QueryPlan = { dataset: datasetId, metrics: [metric], dimensions, filters };

    const hasTime = dimensions.includes('month') || dimensions.includes('date');
    const topN = detectLimit(q);
    if (topN && dimensions.length > 0) {
      plan.sort = { field: metric, direction: topN.direction };
      plan.limit = topN.limit;
    } else if (/\b(highest|most|largest|biggest|best|maximum|max|top|leading)\b/.test(q) && dimensions.length > 0 && !hasTime) {
      plan.sort = { field: metric, direction: 'desc' };
    } else if (/\b(lowest|least|smallest|fewest|worst|minimum|min)\b/.test(q) && dimensions.length > 0 && !hasTime) {
      plan.sort = { field: metric, direction: 'asc' };
    }

    const visualization = detectVisualization(q, dimensions.length > 0);
    if (visualization) plan.visualization = visualization;

    return { kind: 'plan', plan, plannedBy: this.name };
  }
}
