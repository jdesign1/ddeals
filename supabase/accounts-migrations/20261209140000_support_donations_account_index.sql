-- Accounts Supabase project only.
-- Supports account deletion cleanup and the donor foreign key.

CREATE INDEX IF NOT EXISTS support_donations_donor_account_idx
  ON public.support_donations (donor_account_id)
  WHERE donor_account_id IS NOT NULL;
