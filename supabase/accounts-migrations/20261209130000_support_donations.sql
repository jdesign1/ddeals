-- Accounts Supabase project only.
-- Store Apple-verified one-off tips for the public donations history. Donor
-- names are null by default and may be snapshotted only after explicit opt-in.

CREATE TABLE IF NOT EXISTS public.support_donations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_transaction_id text NOT NULL UNIQUE CHECK (btrim(provider_transaction_id) <> ''),
  donor_account_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  product_id text NOT NULL CHECK (product_id IN (
    'nz.dodgydeals.support.small',
    'nz.dodgydeals.support.medium',
    'nz.dodgydeals.support.large'
  )),
  amount_milliunits bigint NOT NULL CHECK (amount_milliunits > 0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  donor_name text CHECK (donor_name IS NULL OR (btrim(donor_name) <> '' AND char_length(donor_name) <= 80)),
  donated_at timestamptz NOT NULL,
  environment text NOT NULL CHECK (environment IN ('Production', 'Sandbox', 'Xcode', 'LocalTesting')),
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS support_donations_recent_idx
  ON public.support_donations (donated_at DESC)
  WHERE refunded_at IS NULL;

ALTER TABLE public.support_donations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_donations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_donations TO service_role;

CREATE OR REPLACE FUNCTION public.clear_support_donation_names_before_account_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.support_donations
  SET donor_name = NULL
  WHERE donor_account_id = OLD.id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_support_donation_names_before_account_deletion()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_support_donation_names_before_account_deletion ON auth.users;
CREATE TRIGGER clear_support_donation_names_before_account_deletion
  BEFORE DELETE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_support_donation_names_before_account_deletion();

NOTIFY pgrst, 'reload schema';
