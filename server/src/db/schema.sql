-- Synthetic banking data model. All dates are ISO-8601 'YYYY-MM-DD' strings.
PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS transactions;
DROP TABLE IF EXISTS onboarding_applications;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS branches;

CREATE TABLE branches (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE,
  city    TEXT NOT NULL,
  region  TEXT NOT NULL CHECK (region IN ('NORTH', 'SOUTH', 'EAST', 'WEST'))
);

CREATE TABLE customers (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  segment     TEXT NOT NULL CHECK (segment IN ('RETAIL', 'SME', 'CORPORATE')),
  branch_id   INTEGER NOT NULL REFERENCES branches (id),
  created_at  TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);

CREATE TABLE onboarding_applications (
  id                INTEGER PRIMARY KEY,
  customer_id       INTEGER NOT NULL REFERENCES customers (id),
  branch_id         INTEGER NOT NULL REFERENCES branches (id),
  segment           TEXT NOT NULL CHECK (segment IN ('RETAIL', 'SME', 'CORPORATE')),
  product           TEXT NOT NULL CHECK (product IN ('SAVINGS', 'CURRENT', 'LOAN', 'CARD')),
  channel           TEXT NOT NULL CHECK (channel IN ('ONLINE', 'BRANCH', 'PARTNER')),
  status            TEXT NOT NULL CHECK (status IN ('APPROVED', 'REJECTED', 'PENDING')),
  rejection_reason  TEXT CHECK (
    (status = 'REJECTED' AND rejection_reason IN
      ('KYC_INCOMPLETE', 'LOW_CREDIT_SCORE', 'DOCUMENT_MISMATCH', 'AML_FLAG', 'INCOME_NOT_VERIFIED'))
    OR (status <> 'REJECTED' AND rejection_reason IS NULL)
  ),
  submitted_at      TEXT NOT NULL CHECK (submitted_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);

CREATE TABLE transactions (
  id           INTEGER PRIMARY KEY,
  customer_id  INTEGER NOT NULL REFERENCES customers (id),
  amount       REAL NOT NULL CHECK (amount > 0),
  type         TEXT NOT NULL CHECK (type IN ('CREDIT', 'DEBIT')),
  channel      TEXT NOT NULL CHECK (channel IN ('ONLINE', 'BRANCH', 'ATM', 'UPI')),
  txn_date     TEXT NOT NULL CHECK (txn_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);

CREATE INDEX idx_customers_branch ON customers (branch_id);
CREATE INDEX idx_customers_segment ON customers (segment);
CREATE INDEX idx_onboarding_submitted ON onboarding_applications (submitted_at);
CREATE INDEX idx_onboarding_branch ON onboarding_applications (branch_id);
CREATE INDEX idx_onboarding_segment_status ON onboarding_applications (segment, status);
CREATE INDEX idx_transactions_customer ON transactions (customer_id);
CREATE INDEX idx_transactions_date ON transactions (txn_date);
