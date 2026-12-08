-- Accounts Supabase project only.
-- Allow free users to see in-app alert events for every product in their
-- own Watchlist while preserving account isolation and existing premium access.

BEGIN;

DROP POLICY IF EXISTS list_price_alert_events_select_own ON public.list_price_alert_events;
CREATE POLICY list_price_alert_events_select_own
  ON public.list_price_alert_events FOR SELECT TO authenticated
  USING (
    (select auth.uid()) = user_id
    AND (
      (select public.current_user_has_premium_access())
      OR list_id IN (
        SELECT l.id
        FROM public.lists AS l
        WHERE l.user_id = (select auth.uid())
          AND lower(btrim(l.name)) = 'watchlist'
      )
    )
  );

COMMIT;
