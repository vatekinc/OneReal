import type {
  ScheduleEPropertyYear,
  ScheduleERawData,
  ScheduleESelection,
  ScheduleESource,
} from '@onereal/types';

export const SCHEDULE_E_INCOME_LINE = 3;

export const SCHEDULE_E_LINES: Array<{ line: number; label: string }> = [
  { line: 3, label: 'Rents received' },
  { line: 5, label: 'Advertising' },
  { line: 6, label: 'Auto and travel' },
  { line: 7, label: 'Cleaning and maintenance' },
  { line: 8, label: 'Commissions' },
  { line: 9, label: 'Insurance' },
  { line: 10, label: 'Legal and other professional fees' },
  { line: 11, label: 'Management fees' },
  { line: 12, label: 'Mortgage interest paid to banks' },
  { line: 13, label: 'Other interest' },
  { line: 14, label: 'Repairs' },
  { line: 15, label: 'Supplies' },
  { line: 16, label: 'Taxes' },
  { line: 17, label: 'Utilities' },
  { line: 18, label: 'Depreciation' },
  { line: 19, label: 'Other' },
];

export const SCHEDULE_E_EXPENSE_LINES = SCHEDULE_E_LINES.filter((l) => l.line !== SCHEDULE_E_INCOME_LINE);

const EXPENSE_TYPE_LINE: Record<string, number> = {
  advertising: 5,
  maintenance: 7,
  insurance: 9,
  legal: 10,
  management: 11,
  mortgage: 12,
  repairs: 14,
  taxes: 16,
  utilities: 17,
};

const DEPOSIT_NOTE =
  'Security deposits are not income. If you kept part of it and that is not already listed, tick it and enter the amount kept.';

/** A transaction as the app sees it, before the user's own choices. */
export interface ScheduleETransaction {
  key: string;
  source: ScheduleESource;
  source_id: string;
  property_id: string;
  date: string;
  kind: 'income' | 'expense';
  category: string;
  party: string | null;
  description: string;
  amount: number;
  default_included: boolean;
  default_line: number;
  /** Why it is left out by default, or what to look at. */
  note: string | null;
  needs_review: boolean;
}

/** A transaction with the user's choices applied. */
export interface ScheduleERow extends ScheduleETransaction {
  included: boolean;
  line: number;
  used_amount: number;
}

export interface ScheduleESummary {
  lines: Record<number, number>;
  total_expenses: number;
  net: number;
}

const round = (n: number) => Math.round(n * 100) / 100;
const yearOf = (d: string) => Number(d.slice(0, 4));

export function selectionKey(source: ScheduleESource, sourceId: string): string {
  return `${source}:${sourceId}`;
}

function describe(r: { invoice_number: string | null; invoice_description: string | null; description: string }) {
  return r.invoice_number ? `${r.invoice_number} ${r.invoice_description ?? ''}`.trim() : r.description;
}

/** Turns ledger rows into Schedule E transactions with default choices for one tax year. */
export function buildScheduleETransactions(raw: ScheduleERawData, year: number): ScheduleETransaction[] {
  const out: ScheduleETransaction[] = [];
  const add = (t: Omit<ScheduleETransaction, 'key'>) =>
    out.push({ ...t, key: selectionKey(t.source, t.source_id) });

  // The app writes an advance payment as an income row plus a credit, with no
  // link between them, so pair them by text, amount and time of entry.
  const creditByIncome = new Map<string, ScheduleERawData['credits'][number]>();
  const incomeYearByCredit = new Map<string, number>();
  for (const inc of raw.income) {
    if (inc.income_type !== 'advance_payment') continue;
    const match = raw.credits.find(
      (c) =>
        c.source === 'advance_payment' &&
        !incomeYearByCredit.has(c.id) &&
        c.amount === inc.amount &&
        inc.description === `Advance payment credit: ${c.reason}` &&
        Math.abs(Date.parse(c.created_at) - Date.parse(inc.created_at)) < 5 * 60 * 1000,
    );
    if (match) {
      creditByIncome.set(inc.id, match);
      incomeYearByCredit.set(match.id, yearOf(inc.transaction_date));
    }
  }

  for (const inc of raw.income) {
    if (yearOf(inc.transaction_date) !== year) continue;
    const base = {
      source: 'income' as const,
      source_id: inc.id,
      property_id: inc.property_id,
      date: inc.transaction_date,
      kind: 'income' as const,
      category: inc.income_type,
      party: inc.tenant_name,
      description: describe(inc),
      amount: inc.amount,
      default_line: SCHEDULE_E_INCOME_LINE,
    };

    if (inc.income_type === 'advance_payment') {
      const credit = creditByIncome.get(inc.id);
      if (!credit) {
        add({
          ...base,
          default_included: false,
          needs_review: true,
          note: 'No matching tenant credit, so this may be a duplicate entry. Tick it only if the money was really received.',
        });
        continue;
      }
      // What was applied by year end is listed invoice by invoice below. Only
      // the unused part is counted here, in the year it was received.
      const applied = credit.applications
        .filter((a) => yearOf(a.applied_at) <= year)
        .reduce((sum, a) => sum + a.amount, 0);
      const unused = round(inc.amount - applied);
      if (unused <= 0) continue;
      const voided = credit.status === 'void';
      add({
        ...base,
        party: credit.tenant_name,
        amount: unused,
        default_included: !voided,
        needs_review: true,
        note: voided
          ? 'The credit for this advance payment was voided. Tick it only if you kept the money.'
          : 'Paid in advance and not yet applied to an invoice. Rent paid in advance is income in the year received. Lower the amount if part of it is a deposit.',
      });
      continue;
    }

    const isDeposit = inc.income_type === 'deposit' || inc.is_deposit;
    add({
      ...base,
      category: isDeposit ? 'deposit' : inc.income_type,
      default_included: !isDeposit,
      needs_review: false,
      note: isDeposit ? DEPOSIT_NOTE : null,
    });
  }

  for (const credit of raw.credits) {
    // Overpayments were counted in full when the payment came in.
    if (credit.source === 'overpayment') continue;
    const incomeYear = incomeYearByCredit.get(credit.id);
    for (const app of credit.applications) {
      if (yearOf(app.applied_at) !== year || !app.property_id) continue;
      const countedEarlier = incomeYear !== undefined && incomeYear < year;
      const manual = credit.source === 'manual';
      add({
        source: 'credit',
        source_id: app.id,
        property_id: app.property_id,
        date: app.applied_at.slice(0, 10),
        kind: 'income',
        category: app.is_deposit ? 'deposit' : manual ? 'manual_credit' : 'advance_payment',
        party: credit.tenant_name,
        description: `${app.invoice_number} ${app.invoice_description} (credit: ${credit.reason})`,
        amount: app.amount,
        default_line: SCHEDULE_E_INCOME_LINE,
        default_included: !app.is_deposit && !countedEarlier && !manual,
        needs_review: false,
        note: app.is_deposit
          ? DEPOSIT_NOTE
          : countedEarlier
            ? 'Received in an earlier year, so it belongs on that year.'
            : manual
              ? 'A manual credit is a discount, not money received. Tick it only if the tenant really paid this amount.'
              : null,
      });
    }
  }

  for (const exp of raw.expenses) {
    const isMortgage = exp.expense_type === 'mortgage';
    const isRefund = exp.expense_type === 'deposit_refund';
    add({
      source: 'expense',
      source_id: exp.id,
      property_id: exp.property_id,
      date: exp.transaction_date,
      kind: 'expense',
      category: exp.expense_type,
      party: exp.vendor_name,
      description: describe(exp),
      amount: exp.amount,
      default_line: EXPENSE_TYPE_LINE[exp.expense_type] ?? 19,
      default_included: !isMortgage && !isRefund,
      needs_review: false,
      note: isMortgage
        ? 'Only the interest part of a mortgage payment is deductible. Enter the Form 1098 interest above instead.'
        : isRefund
          ? 'Returning a deposit is not an expense.'
          : null,
    });
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

export function applySelections(
  transactions: ScheduleETransaction[],
  selections: ScheduleESelection[],
): ScheduleERow[] {
  const byKey = new Map(selections.map((s) => [selectionKey(s.source, s.source_id), s]));
  return transactions.map((t) => {
    const s = byKey.get(t.key);
    return {
      ...t,
      included: s?.included ?? t.default_included,
      line: s?.line ?? t.default_line,
      // The ledger amount may have been lowered after the choice was saved.
      used_amount: s?.amount != null ? Math.min(s.amount, t.amount) : t.amount,
    };
  });
}

export function summarizeScheduleE(rows: ScheduleERow[], info?: ScheduleEPropertyYear): ScheduleESummary {
  const lines: Record<number, number> = {};
  for (const { line } of SCHEDULE_E_LINES) lines[line] = 0;
  for (const r of rows) if (r.included) lines[r.line] += r.used_amount;

  lines[9] += info?.escrow_insurance ?? 0;
  lines[12] += info?.mortgage_interest ?? 0;
  lines[16] += info?.escrow_taxes ?? 0;
  lines[18] += info?.depreciation ?? 0;

  for (const { line } of SCHEDULE_E_LINES) lines[line] = round(lines[line]);
  const total_expenses = round(SCHEDULE_E_EXPENSE_LINES.reduce((sum, l) => sum + lines[l.line], 0));
  return { lines, total_expenses, net: round(lines[SCHEDULE_E_INCOME_LINE] - total_expenses) };
}
