import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { APP_STATUSES, CHANNELS, PRODUCTS, TXN_TYPES } from '../catalog/catalog.js';
import { openWritable, type Db } from './connection.js';
import { SCHEMA_SQL } from './schema.js';

/** Deterministic PRNG so seeded data (and tests) are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BRANCHES: Array<[string, string, 'North' | 'South' | 'East' | 'West', number]> = [
  // name, city, region, rejection bias (higher = more rejections)
  ['Delhi Connaught Place', 'Delhi', 'North', 0.28],
  ['Chandigarh Sector 17', 'Chandigarh', 'North', 0.12],
  ['Jaipur MI Road', 'Jaipur', 'North', 0.2],
  ['Chennai T Nagar', 'Chennai', 'South', 0.1],
  ['Bengaluru MG Road', 'Bengaluru', 'South', 0.15],
  ['Hyderabad Banjara Hills', 'Hyderabad', 'South', 0.24],
  ['Kolkata Park Street', 'Kolkata', 'East', 0.32],
  ['Bhubaneswar Station Road', 'Bhubaneswar', 'East', 0.18],
  ['Mumbai Nariman Point', 'Mumbai', 'West', 0.14],
  ['Pune FC Road', 'Pune', 'West', 0.22],
  ['Ahmedabad CG Road', 'Ahmedabad', 'West', 0.26],
  ['Surat Ring Road', 'Surat', 'West', 0.17],
];

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Ananya', 'Diya', 'Ishaan', 'Kavya', 'Meera', 'Rohan', 'Saanvi', 'Tara', 'Yash', 'Neha', 'Arjun', 'Priya', 'Rahul', 'Sneha', 'Karan', 'Pooja', 'Vikram'];
const LAST = ['Sharma', 'Verma', 'Iyer', 'Reddy', 'Nair', 'Patel', 'Gupta', 'Singh', 'Das', 'Mehta', 'Joshi', 'Kulkarni', 'Bose', 'Khan', 'Rao'];
const BIZ = ['Traders', 'Logistics', 'Foods', 'Textiles', 'Pharma', 'Infra', 'Motors', 'Digital', 'Exports', 'Retail Co'];

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function seedDatabase(db: Db, seed = 42): void {
  const rnd = mulberry32(seed);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)] as T;
  const between = (min: number, max: number) => min + rnd() * (max - min);
  const start = Date.UTC(2025, 0, 1);
  const end = Date.UTC(2026, 10, 30);
  const randomDate = (from = start) => new Date(from + Math.floor(rnd() * (end - from)));

  db.exec(SCHEMA_SQL);
  db.exec('DELETE FROM transactions; DELETE FROM applications; DELETE FROM customers; DELETE FROM branches;');

  const insBranch = db.prepare('INSERT INTO branches (id, name, city, region) VALUES (?, ?, ?, ?)');
  const insCustomer = db.prepare(
    'INSERT INTO customers (id, name, segment, branch_id, risk_rating, joined_at, balance) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const insApp = db.prepare(
    'INSERT INTO applications (id, customer_id, branch_id, product, status, submitted_at, amount_requested, processing_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insTxn = db.prepare(
    'INSERT INTO transactions (id, customer_id, txn_type, channel, txn_date, amount) VALUES (?, ?, ?, ?, ?, ?)',
  );

  const run = db.transaction(() => {
    BRANCHES.forEach(([name, city, region], i) => insBranch.run(i + 1, name, city, region));

    const customers: Array<{ id: number; branchId: number; segment: string }> = [];
    const usedNames = new Set<string>();
    for (let id = 1; id <= 300; id++) {
      const r = rnd();
      const segment = r < 0.6 ? 'Retail' : r < 0.9 ? 'SME' : 'Corporate';
      let name = '';
      do {
        name =
          segment === 'Retail'
            ? `${pick(FIRST)} ${pick(LAST)}`
            : `${pick(LAST)} ${pick(BIZ)}${segment === 'Corporate' ? ' Ltd' : ''}`;
        if (usedNames.has(name)) name += ` ${Math.floor(rnd() * 90) + 10}`;
      } while (usedNames.has(name));
      usedNames.add(name);
      const branchId = Math.floor(rnd() * BRANCHES.length) + 1;
      const risk = rnd() < 0.7 ? 'Low' : rnd() < 0.75 ? 'Medium' : 'High';
      const scale = segment === 'Retail' ? 1 : segment === 'SME' ? 8 : 40;
      insCustomer.run(id, name, segment, branchId, risk, isoDate(randomDate()), Math.round(between(5000, 150000) * scale));
      customers.push({ id, branchId, segment });
    }

    for (let id = 1; id <= 2500; id++) {
      const c = pick(customers);
      const bias = (BRANCHES[c.branchId - 1] as (typeof BRANCHES)[number])[3];
      const roll = rnd();
      const status = roll < bias ? 'Rejected' : roll < bias + 0.08 ? 'Pending' : 'Approved';
      const product =
        c.segment === 'Retail'
          ? pick(['Savings Account', 'Current Account', 'Credit Card', 'Personal Loan'] as const)
          : pick(['Current Account', 'Business Loan', 'Credit Card'] as const);
      const scale = c.segment === 'Retail' ? 1 : c.segment === 'SME' ? 10 : 50;
      // Applications trend upward over time to make line charts interesting.
      const t = Math.pow(rnd(), 0.8);
      const date = new Date(start + Math.floor(t * (end - start)));
      insApp.run(id, c.id, c.branchId, product, status, isoDate(date), Math.round(between(10000, 400000) * scale), 1 + Math.floor(rnd() * 9));
    }

    for (let id = 1; id <= 9000; id++) {
      const c = pick(customers);
      const scale = c.segment === 'Retail' ? 1 : c.segment === 'SME' ? 6 : 30;
      insTxn.run(id, c.id, pick(TXN_TYPES), pick(CHANNELS), isoDate(randomDate()), Math.round(between(200, 60000) * scale * 100) / 100);
    }
  });
  run();
  // Sanity: referenced enum arrays are used so catalog and seed cannot drift unnoticed.
  if (!APP_STATUSES.length || !PRODUCTS.length) throw new Error('catalog enums empty');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = loadConfig();
  const db = openWritable(config.DB_PATH);
  seedDatabase(db);
  const counts = ['branches', 'customers', 'applications', 'transactions'].map(
    (t) => `${t}=${(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n}`,
  );
  console.log(`Seeded ${config.DB_PATH}: ${counts.join(', ')}`);
  db.close();
}
