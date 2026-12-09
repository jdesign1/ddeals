-- Remove human review from community price tips. Passing submissions and edits
-- publish through automated rules; reports from three trusted accounts can
-- hide a published tip automatically.

BEGIN;

CREATE INDEX IF NOT EXISTS community_note_reports_open_note_created_idx
  ON public.community_note_reports (note_id, created_at DESC, reporter_id)
  WHERE status = 'open';

-- A report applies to the current revision. After an author edit closes prior
-- reports, let the same account report the revised tip if needed.
ALTER TABLE public.community_note_reports
  DROP CONSTRAINT IF EXISTS community_note_reports_note_id_reporter_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS community_note_reports_one_open_reporter_per_note_idx
  ON public.community_note_reports (note_id, reporter_id)
  WHERE status = 'open';

-- The same price observation can be useful in different regions. Keep exact
-- same-region repeats blocked while allowing distinct regional tips.
DROP INDEX IF EXISTS public.community_price_notes_pending_duplicate_idx;
CREATE UNIQUE INDEX community_price_notes_pending_duplicate_idx
  ON public.community_price_notes (
    author_id, product_id, source_store_id, price, observed_on, coalesce(region_code, '')
  )
  WHERE status IN ('pending', 'approved');

-- Resolve the existing review backlog without discarding shopper tips.
-- Tips checked under rules_v3 can publish when their account and price data
-- qualify. Older tips stay private and pending until their owner edits/saves;
-- that save runs the current checks and publishes only if they pass.
UPDATE public.community_price_notes AS note
SET status = 'approved',
    published_at = now(),
    publication_method = 'automated',
    automated_approved_at = now(),
    moderation_reason = NULL,
    moderated_at = NULL,
    moderated_by = NULL
WHERE note.status = 'pending'
  AND note.automated_moderation_decision = 'allowed'
  AND note.automated_moderation_provider = 'rules_v3'
  AND note.automated_moderation_mode = 'active'
  AND note.source_store_id IS NOT NULL
  AND note.price IS NOT NULL
  AND note.observed_on IS NOT NULL
  AND note.observed_on <= (now() AT TIME ZONE 'Pacific/Auckland')::date
  AND note.observed_on >= (now() AT TIME ZONE 'Pacific/Auckland')::date - 365
  AND EXISTS (
    SELECT 1
    FROM auth.users AS account
    WHERE account.id = note.author_id
      AND account.email_confirmed_at IS NOT NULL
      AND coalesce(account.is_anonymous, false) = false
  );

UPDATE public.community_price_notes
SET published_at = NULL,
    automated_approved_at = NULL,
    moderation_reason = NULL,
    moderated_at = NULL,
    moderated_by = NULL,
    automated_moderation_decision = 'not_checked',
    automated_moderation_reason = 'not_checked_under_rules_v3',
    automated_moderation_provider = 'rules_v3_migration',
    automated_moderation_checked_at = NULL,
    automated_moderation_mode = 'off'
WHERE status = 'pending';

DROP FUNCTION IF EXISTS public.submit_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text, boolean);

CREATE OR REPLACE FUNCTION public.submit_community_price_note(
  p_author_id uuid,
  p_product_id uuid,
  p_source_store_id text,
  p_price numeric,
  p_observed_on date,
  p_region_code text,
  p_body text,
  p_automated_decision text,
  p_automated_reason text DEFAULT NULL,
  p_automated_mode text DEFAULT 'off',
  p_auto_approve boolean DEFAULT false,
  p_automated_provider text DEFAULT 'rules_v1'
)
RETURNS TABLE (status text, publication_method text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  recent_hour_count integer;
  recent_day_count integer;
  new_zealand_today date := (now() AT TIME ZONE 'Pacific/Auckland')::date;
  resolved_store_name text;
  reason_value text;
  account_email_confirmed_at timestamptz;
  account_is_anonymous boolean;
BEGIN
  IF p_author_id IS NULL OR p_product_id IS NULL THEN
    RAISE EXCEPTION 'invalid note owner or product' USING ERRCODE = 'P0003';
  END IF;
  IF p_automated_mode IS DISTINCT FROM 'active'
    OR p_automated_decision IS DISTINCT FROM 'allowed'
    OR NOT coalesce(p_auto_approve, false)
    OR p_automated_provider IS DISTINCT FROM 'rules_v3' THEN
    RAISE EXCEPTION 'automated policy did not approve this tip' USING ERRCODE = 'P0005';
  END IF;
  IF p_source_store_id IS NULL OR p_price IS NULL OR p_price <= 0 OR p_price > 100000 OR p_observed_on IS NULL THEN
    RAISE EXCEPTION 'complete price evidence is required' USING ERRCODE = 'P0005';
  END IF;
  IF p_observed_on > new_zealand_today OR p_observed_on < new_zealand_today - 365 THEN
    RAISE EXCEPTION 'price date is outside the allowed range' USING ERRCODE = 'P0005';
  END IF;
  IF char_length(btrim(coalesce(p_body, ''))) > 500 THEN
    RAISE EXCEPTION 'tip text is too long' USING ERRCODE = 'P0005';
  END IF;
  reason_value := NULLIF(btrim(coalesce(p_automated_reason, '')), '');

  SELECT account.email_confirmed_at, coalesce(account.is_anonymous, false)
    INTO account_email_confirmed_at, account_is_anonymous
  FROM auth.users AS account
  WHERE account.id = p_author_id;
  IF account_email_confirmed_at IS NULL OR account_is_anonymous THEN
    RAISE EXCEPTION 'account is not eligible for automatic publishing' USING ERRCODE = 'P0005';
  END IF;

  resolved_store_name := CASE p_source_store_id
    WHEN 'newworld' THEN 'New World'
    WHEN 'paknsave' THEN 'PAK''nSAVE'
    WHEN 'woolworths' THEN 'Woolworths'
    WHEN 'foursquare' THEN 'Four Square'
    WHEN 'supervalue' THEN 'SuperValue'
    WHEN 'chemistwarehouse' THEN 'Chemist Warehouse'
    ELSE NULL
  END;
  IF resolved_store_name IS NULL THEN
    RAISE EXCEPTION 'invalid supermarket' USING ERRCODE = 'P0005';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_author_id::text, 0));

  SELECT count(*)::integer INTO recent_hour_count
  FROM public.community_price_notes
  WHERE author_id = p_author_id AND created_at >= now() - interval '1 hour';
  SELECT count(*)::integer INTO recent_day_count
  FROM public.community_price_notes
  WHERE author_id = p_author_id AND created_at >= now() - interval '1 day';
  IF recent_hour_count >= 10 OR recent_day_count >= 50 THEN
    RAISE EXCEPTION 'community note rate limit exceeded' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_price_notes AS existing_note
    WHERE existing_note.author_id = p_author_id
      AND existing_note.product_id = p_product_id
      AND existing_note.source_store_id = p_source_store_id
      AND existing_note.price = p_price
      AND existing_note.observed_on = p_observed_on
      AND existing_note.region_code IS NOT DISTINCT FROM p_region_code
      AND existing_note.status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'duplicate community note' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.community_price_notes (
    product_id, source_store_id, store_name, price, observed_on, region_code,
    body, author_id, status, published_at, publication_method,
    automated_approved_at, automated_moderation_decision,
    automated_moderation_reason, automated_moderation_provider,
    automated_moderation_checked_at, automated_moderation_mode
  ) VALUES (
    p_product_id, p_source_store_id, resolved_store_name, p_price, p_observed_on,
    p_region_code, NULLIF(btrim(coalesce(p_body, '')), ''), p_author_id,
    'approved', now(), 'automated', now(), 'allowed', reason_value,
    p_automated_provider, now(), 'active'
  );

  RETURN QUERY SELECT 'approved'::text, 'automated'::text;
END;
$$;

DROP FUNCTION IF EXISTS public.update_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.update_community_price_note(
  p_note_id uuid,
  p_author_id uuid,
  p_source_store_id text,
  p_price numeric,
  p_observed_on date,
  p_region_code text,
  p_body text,
  p_automated_decision text,
  p_automated_reason text,
  p_automated_mode text,
  p_automated_provider text DEFAULT 'rules_v1'
)
RETURNS TABLE (status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  note_author_id uuid;
  product_id_value uuid;
  previous_status text;
  resolved_store_name text;
  recent_hour_count integer;
  recent_day_count integer;
  new_zealand_today date := (now() AT TIME ZONE 'Pacific/Auckland')::date;
  account_email_confirmed_at timestamptz;
  account_is_anonymous boolean;
  existing_source_store_id text;
  existing_price numeric;
  existing_observed_on date;
  existing_region_code text;
  existing_body text;
BEGIN
  IF p_note_id IS NULL OR p_author_id IS NULL THEN
    RAISE EXCEPTION 'invalid note owner or note' USING ERRCODE = 'P0003';
  END IF;
  IF p_automated_mode IS DISTINCT FROM 'active'
    OR p_automated_decision IS DISTINCT FROM 'allowed'
    OR p_automated_provider IS DISTINCT FROM 'rules_v3' THEN
    RAISE EXCEPTION 'automated policy did not approve this edit' USING ERRCODE = 'P0005';
  END IF;
  IF p_source_store_id IS NULL OR p_price IS NULL OR p_price <= 0 OR p_price > 100000 OR p_observed_on IS NULL THEN
    RAISE EXCEPTION 'complete price evidence is required' USING ERRCODE = 'P0005';
  END IF;
  IF p_observed_on > new_zealand_today OR p_observed_on < new_zealand_today - 365 THEN
    RAISE EXCEPTION 'price date is outside the allowed range' USING ERRCODE = 'P0005';
  END IF;
  IF char_length(btrim(coalesce(p_body, ''))) > 500 THEN
    RAISE EXCEPTION 'tip text is too long' USING ERRCODE = 'P0005';
  END IF;

  SELECT account.email_confirmed_at, coalesce(account.is_anonymous, false)
    INTO account_email_confirmed_at, account_is_anonymous
  FROM auth.users AS account
  WHERE account.id = p_author_id;
  IF account_email_confirmed_at IS NULL OR account_is_anonymous THEN
    RAISE EXCEPTION 'account is not eligible for automatic publishing' USING ERRCODE = 'P0005';
  END IF;

  resolved_store_name := CASE p_source_store_id
    WHEN 'newworld' THEN 'New World'
    WHEN 'paknsave' THEN 'PAK''nSAVE'
    WHEN 'woolworths' THEN 'Woolworths'
    WHEN 'foursquare' THEN 'Four Square'
    WHEN 'supervalue' THEN 'SuperValue'
    WHEN 'chemistwarehouse' THEN 'Chemist Warehouse'
    ELSE NULL
  END;
  IF resolved_store_name IS NULL THEN
    RAISE EXCEPTION 'invalid supermarket' USING ERRCODE = 'P0005';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_author_id::text, 0));

  SELECT n.author_id, n.product_id, n.status, n.source_store_id, n.price, n.observed_on,
    n.region_code, n.body
    INTO note_author_id, product_id_value, previous_status, existing_source_store_id,
      existing_price, existing_observed_on, existing_region_code, existing_body
  FROM public.community_price_notes AS n
  WHERE n.id = p_note_id
  FOR UPDATE;
  IF note_author_id IS NULL OR note_author_id <> p_author_id THEN
    RAISE EXCEPTION 'note does not belong to author' USING ERRCODE = 'P0003';
  END IF;
  IF previous_status NOT IN ('pending', 'approved', 'rejected', 'hidden') THEN
    RAISE EXCEPTION 'note is not available to edit' USING ERRCODE = 'P0002';
  END IF;
  IF previous_status IN ('approved', 'hidden')
    AND existing_source_store_id IS NOT DISTINCT FROM p_source_store_id
    AND existing_price IS NOT DISTINCT FROM p_price
    AND existing_observed_on IS NOT DISTINCT FROM p_observed_on
    AND existing_region_code IS NOT DISTINCT FROM p_region_code
    AND existing_body IS NOT DISTINCT FROM NULLIF(btrim(coalesce(p_body, '')), '') THEN
    RAISE EXCEPTION 'change at least one tip detail before saving' USING ERRCODE = 'P0007';
  END IF;

  SELECT count(*)::integer INTO recent_hour_count
  FROM public.community_note_author_actions
  WHERE author_id = p_author_id AND created_at >= now() - interval '1 hour';
  SELECT count(*)::integer INTO recent_day_count
  FROM public.community_note_author_actions
  WHERE author_id = p_author_id AND created_at >= now() - interval '1 day';
  IF recent_hour_count >= 10 OR recent_day_count >= 50 THEN
    RAISE EXCEPTION 'community note author action rate limit exceeded' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_price_notes AS existing_note
    WHERE existing_note.id <> p_note_id
      AND existing_note.author_id = p_author_id
      AND existing_note.product_id = product_id_value
      AND existing_note.source_store_id = p_source_store_id
      AND existing_note.price = p_price
      AND existing_note.observed_on = p_observed_on
      AND existing_note.region_code IS NOT DISTINCT FROM p_region_code
      AND existing_note.status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'duplicate community note' USING ERRCODE = 'P0004';
  END IF;

  DELETE FROM public.community_note_helpful_votes WHERE note_id = p_note_id;

  UPDATE public.community_price_notes
  SET source_store_id = p_source_store_id,
      store_name = resolved_store_name,
      price = p_price,
      observed_on = p_observed_on,
      region_code = p_region_code,
      body = NULLIF(btrim(coalesce(p_body, '')), ''),
      status = 'approved',
      moderation_reason = NULL,
      moderated_at = NULL,
      moderated_by = NULL,
      published_at = now(),
      publication_method = 'automated',
      automated_approved_at = now(),
      automated_moderation_decision = 'allowed',
      automated_moderation_reason = 'author_edit',
      automated_moderation_provider = p_automated_provider,
      automated_moderation_checked_at = now(),
      automated_moderation_mode = 'active'
  WHERE id = p_note_id;

  INSERT INTO public.community_note_author_actions (
    note_id, author_id, action, previous_status, new_status, reason
  ) VALUES (p_note_id, p_author_id, 'edit', previous_status, 'approved', 'author_edit');

  RETURN QUERY SELECT 'approved'::text;
END;
$$;

-- Reports describe the revision that was reported. An edit closes both open
-- and threshold-actioned reports, then permits fresh reports on that revision.
CREATE OR REPLACE FUNCTION public.close_community_note_reports_after_author_action()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.community_note_reports
  SET status = 'dismissed',
      reviewed_at = now(),
      reviewed_by = NULL,
      resolution_note = CASE
        WHEN NEW.action = 'delete' THEN 'Removed by author'
        ELSE 'Superseded by author edit; report the revised tip if needed.'
      END
  WHERE note_id = NEW.note_id
    AND status IN ('open', 'actioned');

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.close_community_note_reports_after_author_action() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_community_note_reports_after_author_action() TO service_role;

DROP FUNCTION IF EXISTS public.submit_community_note_report(uuid, uuid, text, text);

CREATE FUNCTION public.submit_community_note_report(
  p_note_id uuid,
  p_reporter_id uuid,
  p_reason text,
  p_details text DEFAULT NULL
)
RETURNS TABLE (auto_hidden boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  report_count integer;
  trusted_report_count integer;
  note_author_id uuid;
  account_email_confirmed_at timestamptz;
  account_is_anonymous boolean;
  auto_hidden_value boolean := false;
BEGIN
  IF p_reporter_id IS NULL OR p_note_id IS NULL THEN
    RAISE EXCEPTION 'invalid report owner or note' USING ERRCODE = 'P0003';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'wrong_price', 'abuse', 'personal_information', 'other') THEN
    RAISE EXCEPTION 'invalid report reason' USING ERRCODE = 'P0005';
  END IF;
  IF char_length(coalesce(p_details, '')) > 500 THEN
    RAISE EXCEPTION 'report details are too long' USING ERRCODE = 'P0005';
  END IF;

  SELECT account.email_confirmed_at, coalesce(account.is_anonymous, false)
    INTO account_email_confirmed_at, account_is_anonymous
  FROM auth.users AS account
  WHERE account.id = p_reporter_id;
  IF account_email_confirmed_at IS NULL OR account_is_anonymous THEN
    RAISE EXCEPTION 'reporter is not eligible' USING ERRCODE = 'P0005';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('community-report:' || p_reporter_id::text, 0));
  SELECT count(*)::integer INTO report_count
  FROM public.community_note_reports
  WHERE reporter_id = p_reporter_id AND created_at >= now() - interval '24 hours';
  IF report_count >= 20 THEN
    RAISE EXCEPTION 'Report rate limit reached' USING ERRCODE = 'P0001';
  END IF;

  SELECT note.author_id INTO note_author_id
  FROM public.community_price_notes AS note
  WHERE note.id = p_note_id AND note.status = 'approved' AND note.published_at IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Note is no longer available to report' USING ERRCODE = 'P0002';
  END IF;
  IF note_author_id = p_reporter_id THEN
    RAISE EXCEPTION 'Authors cannot report their own tip' USING ERRCODE = 'P0006';
  END IF;

  UPDATE public.community_note_reports
  SET status = 'dismissed',
      reviewed_at = now(),
      reviewed_by = NULL,
      resolution_note = 'Report window expired without the automatic hide threshold.'
  WHERE note_id = p_note_id
    AND status = 'open'
    AND created_at < now() - interval '24 hours';

  INSERT INTO public.community_note_reports (note_id, reporter_id, reason, details, status)
  VALUES (p_note_id, p_reporter_id, p_reason, NULLIF(btrim(coalesce(p_details, '')), ''), 'open');

  SELECT count(DISTINCT report.reporter_id)::integer INTO trusted_report_count
  FROM public.community_note_reports AS report
  JOIN auth.users AS reporter ON reporter.id = report.reporter_id
  WHERE report.note_id = p_note_id
    AND report.status = 'open'
    AND report.created_at >= now() - interval '24 hours'
    AND report.reporter_id <> note_author_id
    AND reporter.email_confirmed_at IS NOT NULL
    AND coalesce(reporter.is_anonymous, false) = false
    AND report.created_at >= reporter.created_at + interval '7 days';

  IF trusted_report_count >= 3 THEN
    UPDATE public.community_price_notes AS note
    SET status = 'hidden',
        published_at = NULL,
        moderation_reason = 'Automatically hidden after three trusted reports within 24 hours.',
        moderated_at = now(),
        moderated_by = NULL,
        automated_moderation_decision = 'blocked',
        automated_moderation_reason = 'trusted_report_threshold',
        automated_moderation_provider = 'rules_v3',
        automated_moderation_checked_at = now(),
        automated_moderation_mode = 'active'
    WHERE note.id = p_note_id AND note.status = 'approved';
    auto_hidden_value := FOUND;

    IF auto_hidden_value THEN
      UPDATE public.community_note_reports
      SET status = 'actioned',
          reviewed_at = now(),
          reviewed_by = NULL,
          resolution_note = 'Automatically hidden after three trusted reports within 24 hours.'
      WHERE note_id = p_note_id AND status = 'open';
    END IF;
  END IF;

  RETURN QUERY SELECT auto_hidden_value;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Report already exists' USING ERRCODE = 'P0003';
END;
$$;

REVOKE ALL ON FUNCTION public.submit_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION public.update_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_community_price_note(uuid, uuid, text, numeric, date, text, text, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.submit_community_note_report(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_community_note_report(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.moderate_community_price_note(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.dismiss_community_note_report(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
