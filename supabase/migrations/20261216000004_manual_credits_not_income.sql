-- ============================================================
-- Migration: manual credits are not income
--   A manual credit is a discount: it settles an invoice but no
--   money comes in. Only advance payment credits count as income
--   when applied. Updates get_property_statement and the
--   income_entries view (Dashboard, Overview, Financial Reports).
--   Also corrects one 248 WV LLC credit ($2,040, May rent + fire &
--   ambulance) that was real tenant money entered as Manual.
--   Run together with the matching Schedule E code.
-- ============================================================

UPDATE public.credits
SET source = 'advance_payment'
WHERE id = '1011f88e-569b-4d34-a81a-6c4ad671b618'
  AND source = 'manual';

CREATE OR REPLACE VIEW public.income_entries
WITH (security_invoker = true) AS
  SELECT inc.org_id, inc.property_id, inc.amount, inc.income_type, inc.transaction_date
  FROM public.income inc
  WHERE inc.income_type NOT IN ('deposit', 'advance_payment')
    AND NOT EXISTS (
      SELECT 1
      FROM public.payments p
      JOIN public.invoices i ON i.id = p.invoice_id
      WHERE p.income_id = inc.id AND i.is_deposit
    )
  UNION ALL
  SELECT
    ca.org_id,
    i.property_id,
    ca.amount,
    -- Same naming rule as record_payment_with_overpayment
    CASE WHEN LOWER(i.description) LIKE '%rent%' THEN 'rent' ELSE 'other' END,
    ca.applied_at::DATE
  FROM public.credit_applications ca
  JOIN public.credits cr ON cr.id = ca.credit_id
  JOIN public.invoices i ON i.id = ca.invoice_id
  WHERE ca.status = 'active'
    AND cr.source = 'advance_payment'
    AND NOT i.is_deposit;

CREATE OR REPLACE FUNCTION public.get_property_statement(
  p_org_id UUID,
  p_property_id UUID,
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL
)
RETURNS TABLE(
  txn_date DATE,
  sort_key BIGINT,
  txn_type TEXT,
  tenant_or_vendor TEXT,
  description TEXT,
  income_amount NUMERIC,
  expense_amount NUMERIC,
  running_balance NUMERIC
)
LANGUAGE sql STABLE
AS $$
  WITH ledger AS (
    -- Rent and deposit charges (informational — $0 income/expense, amount shown in description)
    SELECT
      i.due_date AS txn_date,
      EXTRACT(EPOCH FROM i.created_at)::BIGINT AS sort_key,
      CASE WHEN i.is_deposit THEN 'deposit_charge' ELSE 'rent_charge' END AS txn_type,
      t.first_name || ' ' || t.last_name AS tenant_or_vendor,
      i.description || ' — $' || TRIM(TO_CHAR(i.amount, '999,999,990.00')) AS description,
      0::NUMERIC AS income_amount,
      0::NUMERIC AS expense_amount
    FROM invoices i
    LEFT JOIN tenants t ON t.id = i.tenant_id
    WHERE i.org_id = p_org_id
      AND i.property_id = p_property_id
      AND i.direction = 'receivable'
      AND i.status NOT IN ('void', 'draft')
      AND (p_from IS NULL OR i.due_date >= p_from)
      AND (p_to IS NULL OR i.due_date <= p_to)

    UNION ALL

    -- Rent payments (cash in). Security deposits are held for the tenant,
    -- so they are shown with the amount in the description and $0 income.
    SELECT
      p.payment_date AS txn_date,
      EXTRACT(EPOCH FROM p.created_at)::BIGINT AS sort_key,
      CASE WHEN dep.is_deposit THEN 'deposit_received' ELSE 'rent_payment' END AS txn_type,
      t.first_name || ' ' || t.last_name AS tenant_or_vendor,
      COALESCE(p.payment_method, '') || ' payment for ' || i.invoice_number
        || CASE WHEN dep.is_deposit
             THEN ' — $' || TRIM(TO_CHAR(p.amount, '999,999,990.00')) ELSE '' END,
      CASE WHEN dep.is_deposit THEN 0 ELSE p.amount END AS income_amount,
      0::NUMERIC AS expense_amount
    FROM payments p
    JOIN invoices i ON i.id = p.invoice_id
    LEFT JOIN income pinc ON pinc.id = p.income_id
    CROSS JOIN LATERAL (
      SELECT i.is_deposit OR COALESCE(pinc.income_type = 'deposit', false) AS is_deposit
    ) dep
    LEFT JOIN tenants t ON t.id = i.tenant_id
    WHERE i.org_id = p_org_id
      AND i.property_id = p_property_id
      AND i.direction = 'receivable'
      AND p.status <> 'void'
      AND (p_from IS NULL OR p.payment_date >= p_from)
      AND (p_to IS NULL OR p.payment_date <= p_to)

    UNION ALL

    -- Credits issued (informational)
    SELECT
      cr.created_at::DATE AS txn_date,
      EXTRACT(EPOCH FROM cr.created_at)::BIGINT AS sort_key,
      'credit_issued'::TEXT AS txn_type,
      t.first_name || ' ' || t.last_name AS tenant_or_vendor,
      'Credit: ' || cr.reason,
      0::NUMERIC AS income_amount,
      0::NUMERIC AS expense_amount
    FROM credits cr
    LEFT JOIN tenants t ON t.id = cr.tenant_id
    WHERE cr.org_id = p_org_id
      AND cr.property_id = p_property_id
      AND cr.status <> 'void'
      AND (p_from IS NULL OR cr.created_at::DATE >= p_from)
      AND (p_to IS NULL OR cr.created_at::DATE <= p_to)

    UNION ALL

    -- Credit applications. Only advance payments are income: a manual
    -- credit is a discount (no money received), and an overpayment was
    -- counted in full when it was received. Deposits are never income.
    SELECT
      ca.applied_at::DATE AS txn_date,
      EXTRACT(EPOCH FROM ca.applied_at)::BIGINT AS sort_key,
      'credit_applied'::TEXT AS txn_type,
      t.first_name || ' ' || t.last_name AS tenant_or_vendor,
      'Credit applied: ' || cr.reason || ' to ' || i.invoice_number
        || CASE WHEN i.is_deposit OR cr.source <> 'advance_payment'
             THEN ' — $' || TRIM(TO_CHAR(ca.amount, '999,999,990.00')) ELSE '' END,
      CASE WHEN i.is_deposit OR cr.source <> 'advance_payment' THEN 0 ELSE ca.amount END AS income_amount,
      0::NUMERIC AS expense_amount
    FROM credit_applications ca
    JOIN credits cr ON cr.id = ca.credit_id
    JOIN invoices i ON i.id = ca.invoice_id
    LEFT JOIN tenants t ON t.id = i.tenant_id
    WHERE ca.org_id = p_org_id
      AND ca.status = 'active'
      AND i.property_id = p_property_id
      AND (p_from IS NULL OR ca.applied_at::DATE >= p_from)
      AND (p_to IS NULL OR ca.applied_at::DATE <= p_to)

    UNION ALL

    -- Expense bills (informational — amount shown in description)
    SELECT
      i.due_date AS txn_date,
      EXTRACT(EPOCH FROM i.created_at)::BIGINT AS sort_key,
      'expense_bill'::TEXT AS txn_type,
      sp.name AS tenant_or_vendor,
      i.description || ' — $' || TRIM(TO_CHAR(i.amount, '999,999,990.00')) AS description,
      0::NUMERIC AS income_amount,
      0::NUMERIC AS expense_amount
    FROM invoices i
    LEFT JOIN service_providers sp ON sp.id = i.provider_id
    WHERE i.org_id = p_org_id
      AND i.property_id = p_property_id
      AND i.direction = 'payable'
      AND i.status NOT IN ('void', 'draft')
      AND (p_from IS NULL OR i.due_date >= p_from)
      AND (p_to IS NULL OR i.due_date <= p_to)

    UNION ALL

    -- Expense payments (cash out)
    SELECT
      p.payment_date AS txn_date,
      EXTRACT(EPOCH FROM p.created_at)::BIGINT AS sort_key,
      'expense_payment'::TEXT AS txn_type,
      sp.name AS tenant_or_vendor,
      COALESCE(p.payment_method, '') || ' payment for ' || i.invoice_number,
      0::NUMERIC AS income_amount,
      p.amount AS expense_amount
    FROM payments p
    JOIN invoices i ON i.id = p.invoice_id
    LEFT JOIN service_providers sp ON sp.id = i.provider_id
    WHERE i.org_id = p_org_id
      AND i.property_id = p_property_id
      AND i.direction = 'payable'
      AND p.status <> 'void'
      AND (p_from IS NULL OR p.payment_date >= p_from)
      AND (p_to IS NULL OR p.payment_date <= p_to)

    UNION ALL

    -- Direct income (manual entries only — exclude payment-generated).
    -- Deposits are not income. An advance payment is counted when its
    -- credit is applied above, so here it is informational.
    SELECT
      inc.transaction_date AS txn_date,
      EXTRACT(EPOCH FROM inc.created_at)::BIGINT AS sort_key,
      CASE inc.income_type
        WHEN 'deposit' THEN 'deposit_received'
        WHEN 'advance_payment' THEN 'advance_payment'
        ELSE 'income'
      END AS txn_type,
      NULL::TEXT AS tenant_or_vendor,
      inc.description
        || CASE WHEN inc.income_type IN ('deposit', 'advance_payment')
             THEN ' — $' || TRIM(TO_CHAR(inc.amount, '999,999,990.00')) ELSE '' END,
      CASE WHEN inc.income_type IN ('deposit', 'advance_payment') THEN 0 ELSE inc.amount END AS income_amount,
      0::NUMERIC AS expense_amount
    FROM income inc
    WHERE inc.org_id = p_org_id
      AND inc.property_id = p_property_id
      AND (p_from IS NULL OR inc.transaction_date >= p_from)
      AND (p_to IS NULL OR inc.transaction_date <= p_to)
      AND NOT EXISTS (
        SELECT 1 FROM payments px WHERE px.income_id = inc.id
      )

    UNION ALL

    -- Direct expenses (manual entries only — exclude payment-generated).
    -- Returning a deposit is not an expense.
    SELECT
      exp.transaction_date AS txn_date,
      EXTRACT(EPOCH FROM exp.created_at)::BIGINT AS sort_key,
      CASE WHEN exp.expense_type = 'deposit_refund' THEN 'deposit_refund' ELSE 'expense' END AS txn_type,
      sp.name AS tenant_or_vendor,
      COALESCE(NULLIF(TRIM(exp.description), ''), INITCAP(REPLACE(exp.expense_type, '_', ' ')))
        || CASE WHEN exp.expense_type = 'deposit_refund'
             THEN ' — $' || TRIM(TO_CHAR(exp.amount, '999,999,990.00')) ELSE '' END AS description,
      0::NUMERIC AS income_amount,
      CASE WHEN exp.expense_type = 'deposit_refund' THEN 0 ELSE exp.amount END AS expense_amount
    FROM expenses exp
    LEFT JOIN service_providers sp ON sp.id = exp.provider_id
    WHERE exp.org_id = p_org_id
      AND exp.property_id = p_property_id
      AND (p_from IS NULL OR exp.transaction_date >= p_from)
      AND (p_to IS NULL OR exp.transaction_date <= p_to)
      AND NOT EXISTS (
        SELECT 1 FROM payments px WHERE px.expense_id = exp.id
      )
  )
  SELECT
    l.txn_date,
    l.sort_key,
    l.txn_type,
    l.tenant_or_vendor,
    l.description,
    l.income_amount,
    l.expense_amount,
    SUM(l.income_amount - l.expense_amount) OVER (ORDER BY l.txn_date, l.sort_key) AS running_balance
  FROM ledger l
  ORDER BY l.txn_date, l.sort_key;
$$;
