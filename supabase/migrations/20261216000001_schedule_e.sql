-- ============================================================
-- Migration: Schedule E worksheet
--   1. schedule_e_transactions: the user's choice per transaction
--      (include or not, Schedule E line, amount to use). No row
--      means "use the app's default". source_id points at income,
--      expenses or credit_applications, so it has no FK; rows for
--      deleted transactions are simply never read.
--   2. schedule_e_properties: per property and tax year, the
--      figures that are not in the ledger (1098 interest, escrow
--      payments, depreciation, rental days).
--   Managers only: tenants are org members too and must not see it.
-- ============================================================

CREATE TABLE public.schedule_e_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('income', 'expense', 'credit')),
  source_id UUID NOT NULL,
  included BOOLEAN NOT NULL,
  line SMALLINT CHECK (line = 3 OR line BETWEEN 5 AND 19),
  amount DECIMAL(10,2) CHECK (amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, source, source_id)
);

CREATE TABLE public.schedule_e_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  tax_year SMALLINT NOT NULL CHECK (tax_year BETWEEN 2000 AND 2100),
  included BOOLEAN NOT NULL DEFAULT true,
  fair_rental_days SMALLINT CHECK (fair_rental_days BETWEEN 0 AND 366),
  personal_use_days SMALLINT CHECK (personal_use_days BETWEEN 0 AND 366),
  mortgage_interest DECIMAL(12,2) CHECK (mortgage_interest >= 0),
  escrow_taxes DECIMAL(12,2) CHECK (escrow_taxes >= 0),
  escrow_insurance DECIMAL(12,2) CHECK (escrow_insurance >= 0),
  depreciation DECIMAL(12,2) CHECK (depreciation >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, property_id, tax_year)
);

CREATE TRIGGER set_schedule_e_transactions_updated_at
  BEFORE UPDATE ON public.schedule_e_transactions
  FOR EACH ROW EXECUTE FUNCTION extensions.moddatetime(updated_at);

CREATE TRIGGER set_schedule_e_properties_updated_at
  BEFORE UPDATE ON public.schedule_e_properties
  FOR EACH ROW EXECUTE FUNCTION extensions.moddatetime(updated_at);

ALTER TABLE public.schedule_e_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_e_properties ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Managers manage schedule e transactions"
  ON public.schedule_e_transactions FOR ALL
  USING (org_id IN (SELECT public.get_user_managed_org_ids()))
  WITH CHECK (org_id IN (SELECT public.get_user_managed_org_ids()));

CREATE POLICY "Managers manage schedule e properties"
  ON public.schedule_e_properties FOR ALL
  USING (org_id IN (SELECT public.get_user_managed_org_ids()))
  WITH CHECK (
    org_id IN (SELECT public.get_user_managed_org_ids())
    AND EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id = property_id AND p.org_id = schedule_e_properties.org_id
    )
  );

REVOKE ALL ON public.schedule_e_transactions, public.schedule_e_properties FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.schedule_e_transactions, public.schedule_e_properties TO authenticated;
GRANT ALL
  ON public.schedule_e_transactions, public.schedule_e_properties TO service_role;
