import type { ColumnType, DatasetName } from '../types.js';

export interface ColumnDef {
  name: string;
  label: string;
  type: ColumnType;
  /** Closed set of allowed values (enum-like string columns). Used for validation and NL matching. */
  values?: readonly string[];
  /** Monetary amount (shown with the rupee symbol). */
  currency?: boolean;
}

export interface DatasetDef {
  name: DatasetName;
  /** Read-only SQL view the dataset is served from. Never a base table. */
  view: string;
  label: string;
  description: string;
  /** Default date column for time grouping. */
  dateColumn?: string;
  columns: readonly ColumnDef[];
}

export const SEGMENTS = ['Retail', 'SME', 'Corporate'] as const;
export const REGIONS = ['North', 'South', 'East', 'West'] as const;
export const PRODUCTS = ['Savings Account', 'Current Account', 'Credit Card', 'Personal Loan', 'Business Loan'] as const;
export const APP_STATUSES = ['Approved', 'Rejected', 'Pending'] as const;
export const TXN_TYPES = ['Deposit', 'Withdrawal', 'Transfer', 'Payment'] as const;
export const CHANNELS = ['Branch', 'Mobile', 'Online', 'ATM'] as const;
export const RISK_RATINGS = ['Low', 'Medium', 'High'] as const;

/** Must match the branches inserted by db/seed.ts (checked by a test). */
export const BRANCH_NAMES = [
  'Delhi Connaught Place', 'Chandigarh Sector 17', 'Jaipur MI Road', 'Chennai T Nagar', 'Bengaluru MG Road',
  'Hyderabad Banjara Hills', 'Kolkata Park Street', 'Bhubaneswar Station Road', 'Mumbai Nariman Point',
  'Pune FC Road', 'Ahmedabad CG Road', 'Surat Ring Road',
] as const;
export const CITIES = [
  'Delhi', 'Chandigarh', 'Jaipur', 'Chennai', 'Bengaluru', 'Hyderabad', 'Kolkata', 'Bhubaneswar', 'Mumbai', 'Pune', 'Ahmedabad', 'Surat',
] as const;

export const CATALOG: readonly DatasetDef[] = [
  {
    name: 'applications',
    view: 'v_applications',
    label: 'Onboarding applications',
    description: 'Customer onboarding applications with decision status, product, branch and segment.',
    dateColumn: 'submitted_at',
    columns: [
      { name: 'customer_name', label: 'Customer', type: 'string' },
      { name: 'segment', label: 'Segment', type: 'string', values: SEGMENTS },
      { name: 'branch_name', label: 'Branch', type: 'string', values: BRANCH_NAMES },
      { name: 'city', label: 'City', type: 'string', values: CITIES },
      { name: 'region', label: 'Region', type: 'string', values: REGIONS },
      { name: 'product', label: 'Product', type: 'string', values: PRODUCTS },
      { name: 'status', label: 'Status', type: 'string', values: APP_STATUSES },
      { name: 'submitted_at', label: 'Submitted date', type: 'date' },
      { name: 'amount_requested', label: 'Amount requested', type: 'number', currency: true },
      { name: 'processing_days', label: 'Processing days', type: 'number' },
    ],
  },
  {
    name: 'transactions',
    view: 'v_transactions',
    label: 'Transactions',
    description: 'Customer account transactions with type, channel, amount, branch and segment.',
    dateColumn: 'txn_date',
    columns: [
      { name: 'customer_name', label: 'Customer', type: 'string' },
      { name: 'segment', label: 'Segment', type: 'string', values: SEGMENTS },
      { name: 'branch_name', label: 'Branch', type: 'string', values: BRANCH_NAMES },
      { name: 'city', label: 'City', type: 'string', values: CITIES },
      { name: 'region', label: 'Region', type: 'string', values: REGIONS },
      { name: 'txn_type', label: 'Transaction type', type: 'string', values: TXN_TYPES },
      { name: 'channel', label: 'Channel', type: 'string', values: CHANNELS },
      { name: 'txn_date', label: 'Transaction date', type: 'date' },
      { name: 'amount', label: 'Amount', type: 'number', currency: true },
    ],
  },
  {
    name: 'customers',
    view: 'v_customers',
    label: 'Customers and branches',
    description: 'Customer master data joined with branch information, risk rating and balance.',
    dateColumn: 'joined_at',
    columns: [
      { name: 'customer_name', label: 'Customer', type: 'string' },
      { name: 'segment', label: 'Segment', type: 'string', values: SEGMENTS },
      { name: 'branch_name', label: 'Branch', type: 'string', values: BRANCH_NAMES },
      { name: 'city', label: 'City', type: 'string', values: CITIES },
      { name: 'region', label: 'Region', type: 'string', values: REGIONS },
      { name: 'risk_rating', label: 'Risk rating', type: 'string', values: RISK_RATINGS },
      { name: 'joined_at', label: 'Joined date', type: 'date' },
      { name: 'balance', label: 'Balance', type: 'number', currency: true },
    ],
  },
];

const byName = new Map<DatasetName, DatasetDef>(CATALOG.map((d) => [d.name, d]));

export function getDataset(name: DatasetName): DatasetDef {
  const d = byName.get(name);
  if (!d) throw new Error(`Unknown dataset ${name}`);
  return d;
}

export function getColumn(dataset: DatasetDef, name: string): ColumnDef | undefined {
  return dataset.columns.find((c) => c.name === name);
}

export const ALLOWED_VIEWS: ReadonlySet<string> = new Set(CATALOG.map((d) => d.view));

export const SUGGESTED_QUESTIONS: readonly string[] = [
  'Show monthly onboarding applications by customer segment',
  'Which branches have the highest rejection rate?',
  'Compare retail and SME onboarding volumes',
  'Show the top five customers by transaction value',
  'What is the total transaction value?',
  'Average amount requested by product',
  'Which customers have high risk?',
];

/** Columns returned by list questions ("list all customers"). */
export const DEFAULT_LIST_COLUMNS: Record<DatasetName, readonly string[]> = {
  customers: ['customer_name', 'segment', 'branch_name', 'risk_rating', 'balance'],
  applications: ['customer_name', 'segment', 'branch_name', 'product', 'status', 'submitted_at', 'amount_requested'],
  transactions: ['customer_name', 'txn_type', 'channel', 'txn_date', 'amount', 'branch_name'],
};
