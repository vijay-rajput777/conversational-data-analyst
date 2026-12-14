/** Base tables plus read-only views. The query layer only ever touches the views. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL,
  region TEXT NOT NULL CHECK (region IN ('North','South','East','West'))
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  segment TEXT NOT NULL CHECK (segment IN ('Retail','SME','Corporate')),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  risk_rating TEXT NOT NULL CHECK (risk_rating IN ('Low','Medium','High')),
  joined_at TEXT NOT NULL,
  balance REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  product TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Approved','Rejected','Pending')),
  submitted_at TEXT NOT NULL,
  amount_requested REAL NOT NULL,
  processing_days INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  txn_type TEXT NOT NULL CHECK (txn_type IN ('Deposit','Withdrawal','Transfer','Payment')),
  channel TEXT NOT NULL CHECK (channel IN ('Branch','Mobile','Online','ATM')),
  txn_date TEXT NOT NULL,
  amount REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_submitted ON applications(submitted_at);
CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(txn_date);

DROP VIEW IF EXISTS v_applications;
CREATE VIEW v_applications AS
SELECT a.id, c.name AS customer_name, c.segment AS segment, b.name AS branch_name, b.city AS city,
       b.region AS region, a.product AS product, a.status AS status, a.submitted_at AS submitted_at,
       a.amount_requested AS amount_requested, a.processing_days AS processing_days
FROM applications a JOIN customers c ON c.id = a.customer_id JOIN branches b ON b.id = a.branch_id;

DROP VIEW IF EXISTS v_transactions;
CREATE VIEW v_transactions AS
SELECT t.id, c.name AS customer_name, c.segment AS segment, b.name AS branch_name, b.city AS city,
       b.region AS region, t.txn_type AS txn_type, t.channel AS channel, t.txn_date AS txn_date, t.amount AS amount
FROM transactions t JOIN customers c ON c.id = t.customer_id JOIN branches b ON b.id = c.branch_id;

DROP VIEW IF EXISTS v_customers;
CREATE VIEW v_customers AS
SELECT c.id, c.name AS customer_name, c.segment AS segment, b.name AS branch_name, b.city AS city,
       b.region AS region, c.risk_rating AS risk_rating, c.joined_at AS joined_at, c.balance AS balance
FROM customers c JOIN branches b ON b.id = c.branch_id;
`;
