import type { SupabaseClient } from '@supabase/supabase-js';
import type { ScheduleEPropertyYear, ScheduleERawData, ScheduleESelection } from '@onereal/types';

type Client = SupabaseClient;

const PAGE = 1000;

/** PostgREST caps a response at 1,000 rows; a tax total must not stop there silently. */
async function fetchAll(build: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

const numOrNull = (v: any) => (v == null ? null : Number(v));
const personName = (t: any) => (t ? `${t.first_name ?? ''} ${t.last_name ?? ''}`.trim() || null : null);
const invoiceOf = (row: any) => (Array.isArray(row.payments) ? row.payments[0] : row.payments)?.invoices ?? null;

export async function getScheduleERawData(
  client: Client,
  orgId: string,
  year: number,
): Promise<ScheduleERawData> {
  const db = client as any;
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const incomeColumns =
    'id, property_id, amount, income_type, description, transaction_date, created_at, ' +
    'payments(invoices(invoice_number, description, is_deposit, tenants(first_name, last_name)))';

  const [income, otherAdvances, expenses, credits] = await Promise.all([
    fetchAll(() =>
      db.from('income').select(incomeColumns).eq('org_id', orgId)
        .gte('transaction_date', from).lte('transaction_date', to)),
    // Advances from other years, to tell which credits were already counted.
    fetchAll(() =>
      db.from('income').select(incomeColumns).eq('org_id', orgId).eq('income_type', 'advance_payment')
        .or(`transaction_date.lt.${from},transaction_date.gt.${to}`)),
    fetchAll(() =>
      db.from('expenses')
        .select(
          'id, property_id, amount, expense_type, description, transaction_date, ' +
          'service_providers(name), payments(invoices(invoice_number, description))',
        )
        .eq('org_id', orgId).gte('transaction_date', from).lte('transaction_date', to)),
    fetchAll(() =>
      db.from('credits')
        .select(
          'id, amount, reason, source, status, created_at, tenants(first_name, last_name), ' +
          'credit_applications(id, amount, status, applied_at, ' +
          'invoices(invoice_number, description, property_id, is_deposit))',
        )
        .eq('org_id', orgId)),
  ]);

  return {
    income: [...income, ...otherAdvances].map((r) => {
      const invoice = invoiceOf(r);
      return {
        id: r.id,
        property_id: r.property_id,
        amount: Number(r.amount),
        income_type: r.income_type,
        description: r.description ?? '',
        transaction_date: r.transaction_date,
        created_at: r.created_at,
        invoice_number: invoice?.invoice_number ?? null,
        invoice_description: invoice?.description ?? null,
        is_deposit: invoice?.is_deposit ?? false,
        tenant_name: personName(invoice?.tenants),
      };
    }),
    expenses: expenses.map((r) => {
      const invoice = invoiceOf(r);
      return {
        id: r.id,
        property_id: r.property_id,
        amount: Number(r.amount),
        expense_type: r.expense_type,
        description: r.description ?? '',
        transaction_date: r.transaction_date,
        invoice_number: invoice?.invoice_number ?? null,
        invoice_description: invoice?.description ?? null,
        vendor_name: r.service_providers?.name ?? null,
      };
    }),
    credits: credits.map((c) => ({
      id: c.id,
      amount: Number(c.amount),
      reason: c.reason,
      source: c.source,
      status: c.status,
      created_at: c.created_at,
      tenant_name: personName(c.tenants),
      applications: (c.credit_applications ?? [])
        .filter((a: any) => a.status === 'active')
        .map((a: any) => ({
          id: a.id,
          amount: Number(a.amount),
          applied_at: a.applied_at,
          invoice_number: a.invoices?.invoice_number ?? '',
          invoice_description: a.invoices?.description ?? '',
          property_id: a.invoices?.property_id ?? null,
          is_deposit: a.invoices?.is_deposit ?? false,
        })),
    })),
  };
}

export async function getScheduleESelections(client: Client, orgId: string): Promise<ScheduleESelection[]> {
  const rows = await fetchAll(() =>
    (client as any).from('schedule_e_transactions')
      .select('id, source, source_id, included, line, amount').eq('org_id', orgId));
  return rows.map((r) => ({
    source: r.source,
    source_id: r.source_id,
    included: r.included,
    line: numOrNull(r.line),
    amount: numOrNull(r.amount),
  }));
}

export async function getScheduleEPropertyYears(
  client: Client,
  orgId: string,
  year: number,
): Promise<ScheduleEPropertyYear[]> {
  const rows = await fetchAll(() =>
    (client as any).from('schedule_e_properties').select('*').eq('org_id', orgId).eq('tax_year', year));
  return rows.map((r) => ({
    property_id: r.property_id,
    tax_year: r.tax_year,
    included: r.included,
    fair_rental_days: numOrNull(r.fair_rental_days),
    personal_use_days: numOrNull(r.personal_use_days),
    mortgage_interest: numOrNull(r.mortgage_interest),
    escrow_taxes: numOrNull(r.escrow_taxes),
    escrow_insurance: numOrNull(r.escrow_insurance),
    depreciation: numOrNull(r.depreciation),
  }));
}
