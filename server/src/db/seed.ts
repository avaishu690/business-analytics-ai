import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';

export const SEED = 42;
export const DATE_WINDOW = { start: '2025-12-01', end: '2026-11-30' } as const;
export const SEED_COUNTS = { branches: 8, customers: 240, applications: 1500, transactions: 4000 } as const;

type Segment = 'RETAIL' | 'SME' | 'CORPORATE';
type Rng = () => number;

/** mulberry32: tiny, fast, deterministic 32-bit PRNG. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface BranchSeed {
  name: string;
  city: string;
  region: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
  /** Base probability that a decided application at this branch is rejected. */
  rejectionBias: number;
}

const BRANCHES: BranchSeed[] = [
  { name: 'Mumbai Fort', city: 'Mumbai', region: 'WEST', rejectionBias: 0.18 },
  { name: 'Pune Camp', city: 'Pune', region: 'WEST', rejectionBias: 0.24 },
  { name: 'Delhi Connaught Place', city: 'New Delhi', region: 'NORTH', rejectionBias: 0.3 },
  { name: 'Jaipur MI Road', city: 'Jaipur', region: 'NORTH', rejectionBias: 0.36 },
  { name: 'Bengaluru MG Road', city: 'Bengaluru', region: 'SOUTH', rejectionBias: 0.14 },
  { name: 'Chennai T Nagar', city: 'Chennai', region: 'SOUTH', rejectionBias: 0.21 },
  { name: 'Kolkata Park Street', city: 'Kolkata', region: 'EAST', rejectionBias: 0.33 },
  { name: 'Bhubaneswar Saheed Nagar', city: 'Bhubaneswar', region: 'EAST', rejectionBias: 0.27 },
];

const FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Krishna', 'Ishaan', 'Rohan',
  'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Kavya', 'Meera', 'Priya', 'Nisha', 'Pooja', 'Lakshmi',
];
const LAST_NAMES = [
  'Sharma', 'Verma', 'Iyer', 'Reddy', 'Nair', 'Patel', 'Gupta', 'Banerjee', 'Das', 'Mehta',
  'Joshi', 'Kulkarni', 'Singh', 'Rao', 'Menon', 'Chatterjee', 'Agarwal', 'Pillai',
];
const SME_SUFFIXES = ['Traders', 'Enterprises', 'Textiles', 'Foods', 'Logistics', 'Pharma', 'Electricals', 'Handicrafts'];
const CORPORATE_PREFIXES = ['Indus', 'Sahyadri', 'Ganga', 'Deccan', 'Kaveri', 'Himalaya', 'Narmada', 'Vindhya', 'Konark', 'Aravalli'];
const CORPORATE_SUFFIXES = ['Industries Ltd', 'Infra Ltd', 'Technologies Ltd', 'Steel Ltd', 'Motors Ltd', 'Power Ltd'];
const REJECTION_REASONS = ['KYC_INCOMPLETE', 'LOW_CREDIT_SCORE', 'DOCUMENT_MISMATCH', 'AML_FLAG', 'INCOME_NOT_VERIFIED'] as const;

/** Transaction amount range in INR per segment (log-uniform between min and max). */
const AMOUNT_RANGE: Record<Segment, [number, number]> = {
  RETAIL: [200, 75_000],
  SME: [5_000, 8_00_000],
  CORPORATE: [50_000, 75_00_000],
};

function pick<T>(rng: Rng, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) throw new Error('pick() called with an empty list');
  return item;
}

function weighted<T extends string>(rng: Rng, weights: Record<T, number>): T {
  const entries = Object.entries(weights) as [T, number][];
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  const last = entries[entries.length - 1];
  if (!last) throw new Error('weighted() called with no weights');
  return last[0];
}

const DAY_MS = 86_400_000;
const START_MS = Date.parse(`${DATE_WINDOW.start}T00:00:00Z`);
const END_MS = Date.parse(`${DATE_WINDOW.end}T00:00:00Z`);

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Random date between `fromIso` (inclusive) and the end of the window (inclusive). */
function randomDateFrom(rng: Rng, fromIso: string): string {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const days = Math.round((END_MS - fromMs) / DAY_MS);
  return toIsoDate(fromMs + Math.floor(rng() * (days + 1)) * DAY_MS);
}

function uniqueName(candidate: string, used: Set<string>): string {
  let name = candidate;
  for (let n = 2; used.has(name); n += 1) name = `${candidate} ${n}`;
  used.add(name);
  return name;
}

function customerName(rng: Rng, segment: Segment, used: Set<string>): string {
  switch (segment) {
    case 'RETAIL':
      return uniqueName(`${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`, used);
    case 'SME':
      return uniqueName(`${pick(rng, LAST_NAMES)} ${pick(rng, SME_SUFFIXES)}`, used);
    case 'CORPORATE':
      return uniqueName(`${pick(rng, CORPORATE_PREFIXES)} ${pick(rng, CORPORATE_SUFFIXES)}`, used);
  }
}

interface CustomerRow {
  id: number;
  segment: Segment;
  branchId: number;
  createdAt: string;
}

export interface SeedSummary {
  branches: number;
  customers: number;
  applications: number;
  transactions: number;
}

/** Creates the schema and fills it with deterministic synthetic data (seed 42). */
export function seedDatabase(db: Database.Database, seed: number = SEED): SeedSummary {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  db.exec(schema);
  const rng = mulberry32(seed);

  const insertBranch = db.prepare('INSERT INTO branches (id, name, city, region) VALUES (?, ?, ?, ?)');
  const insertCustomer = db.prepare(
    'INSERT INTO customers (id, name, segment, branch_id, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const insertApplication = db.prepare(
    `INSERT INTO onboarding_applications
       (id, customer_id, branch_id, segment, product, channel, status, rejection_reason, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertTransaction = db.prepare(
    'INSERT INTO transactions (id, customer_id, amount, type, channel, txn_date) VALUES (?, ?, ?, ?, ?, ?)',
  );

  const run = db.transaction(() => {
    BRANCHES.forEach((b, i) => insertBranch.run(i + 1, b.name, b.city, b.region));

    // Customers are created in the first ~8 months so every customer has activity to analyse.
    const customers: CustomerRow[] = [];
    const usedNames = new Set<string>();
    const latestCreationMs = END_MS - 120 * DAY_MS;
    for (let id = 1; id <= SEED_COUNTS.customers; id += 1) {
      const segment = weighted<Segment>(rng, { RETAIL: 65, SME: 25, CORPORATE: 10 });
      const branchId = 1 + Math.floor(rng() * BRANCHES.length);
      const createdAt = toIsoDate(START_MS + Math.floor(rng() * ((latestCreationMs - START_MS) / DAY_MS)) * DAY_MS);
      insertCustomer.run(id, customerName(rng, segment, usedNames), segment, branchId, createdAt);
      customers.push({ id, segment, branchId, createdAt });
    }

    for (let id = 1; id <= SEED_COUNTS.applications; id += 1) {
      const customer = pick(rng, customers);
      // Most applications go through the home branch; some are submitted elsewhere.
      const branchId = rng() < 0.85 ? customer.branchId : 1 + Math.floor(rng() * BRANCHES.length);
      const branch = BRANCHES[branchId - 1];
      if (!branch) throw new Error(`Unknown branch ${branchId}`);

      const product =
        customer.segment === 'RETAIL'
          ? weighted(rng, { SAVINGS: 45, CARD: 30, LOAN: 20, CURRENT: 5 })
          : weighted(rng, { CURRENT: 45, LOAN: 35, CARD: 10, SAVINGS: 10 });
      const channel = weighted(rng, { ONLINE: 50, BRANCH: 35, PARTNER: 15 });

      let rejectionProbability = branch.rejectionBias;
      if (customer.segment === 'SME') rejectionProbability += 0.04;
      if (customer.segment === 'CORPORATE') rejectionProbability -= 0.06;
      if (product === 'LOAN') rejectionProbability += 0.07;
      if (channel === 'PARTNER') rejectionProbability += 0.03;

      const status = rng() < 0.08 ? 'PENDING' : rng() < rejectionProbability ? 'REJECTED' : 'APPROVED';
      const reason = status === 'REJECTED' ? pick(rng, REJECTION_REASONS) : null;
      const submittedAt = randomDateFrom(rng, customer.createdAt);
      insertApplication.run(id, customer.id, branchId, customer.segment, product, channel, status, reason, submittedAt);
    }

    for (let id = 1; id <= SEED_COUNTS.transactions; id += 1) {
      const customer = pick(rng, customers);
      const [min, max] = AMOUNT_RANGE[customer.segment];
      const amount = Math.round(min * (max / min) ** rng() * 100) / 100;
      const type = rng() < 0.45 ? 'CREDIT' : 'DEBIT';
      const channel =
        customer.segment === 'RETAIL'
          ? weighted(rng, { UPI: 45, ONLINE: 25, ATM: 20, BRANCH: 10 })
          : weighted(rng, { ONLINE: 55, BRANCH: 25, UPI: 15, ATM: 5 });
      insertTransaction.run(id, customer.id, amount, type, channel, randomDateFrom(rng, customer.createdAt));
    }
  });
  run();

  return {
    branches: BRANCHES.length,
    customers: SEED_COUNTS.customers,
    applications: SEED_COUNTS.applications,
    transactions: SEED_COUNTS.transactions,
  };
}
