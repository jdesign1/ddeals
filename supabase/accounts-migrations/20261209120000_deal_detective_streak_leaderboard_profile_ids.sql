-- Keep leaderboard profile IDs available to the authenticated mobile API
-- without changing the existing public-safe leaderboard RPC contract.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_deal_detective_streak_leaderboard_with_profiles(
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  rank_position bigint,
  user_id uuid,
  display_name text,
  city text,
  best_streak integer,
  current_streak integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH eligible_authors AS (
    SELECT DISTINCT ON (note.author_id)
      note.author_id AS user_id,
      COALESCE(NULLIF(btrim(note.author_display_name_snapshot), ''), 'Community shopper') AS display_name
    FROM public.community_price_notes AS note
    WHERE note.author_id IS NOT NULL
      AND note.status = 'approved'
      AND note.published_at IS NOT NULL
    ORDER BY note.author_id, note.published_at DESC, note.id DESC
  ),
  ranked AS (
    SELECT
      row_number() OVER (
        ORDER BY stats.best_streak DESC, stats.current_streak DESC, eligible.display_name ASC, eligible.user_id ASC
      ) AS rank_position,
      eligible.user_id,
      eligible.display_name,
      NULLIF(btrim(profile.city), '') AS city,
      stats.best_streak,
      stats.current_streak
    FROM public.deal_detective_streak_stats AS stats
    INNER JOIN eligible_authors AS eligible ON eligible.user_id = stats.user_id
    LEFT JOIN public.profiles AS profile ON profile.id = stats.user_id
  )
  SELECT
    ranked.rank_position,
    ranked.user_id,
    ranked.display_name,
    ranked.city,
    ranked.best_streak,
    ranked.current_streak
  FROM ranked
  WHERE ranked.rank_position > greatest(COALESCE(p_offset, 0), 0)
  ORDER BY ranked.rank_position
  LIMIT least(greatest(COALESCE(p_limit, 50), 1), 50);
$$;

REVOKE ALL ON FUNCTION public.get_deal_detective_streak_leaderboard_with_profiles(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_deal_detective_streak_leaderboard_with_profiles(integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
