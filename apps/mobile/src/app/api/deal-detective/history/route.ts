import { getAuthenticatedAccount, requireAccountsAdmin } from "@/lib/accounts-server";
import { newZealandGameDate } from "@/lib/daily-game-date";
import { dealDetectivePairKey } from "@/lib/deal-detective-quiz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const token = getBearerToken(request);
  if (!token) return Response.json({ error: "Sign in to load your Deal Detective history." }, { status: 401 });

  try {
    const authStartedAt = performance.now();
    const account = await getAuthenticatedAccount(token);
    const authMs = performance.now() - authStartedAt;
    if (!account || account.is_anonymous) return Response.json({ error: "Sign in to load your Deal Detective history." }, { status: 401 });

    const accounts = requireAccountsAdmin();
    let pairHistoryMs = 0;
    let completionMs = 0;
    const pairStartedAt = performance.now();
    const completionStartedAt = performance.now();
    const [pairHistory, dailyCompletions] = await Promise.all([
      accounts
        .from("deal_detective_quiz_attempts")
        .select("left_deal_key,right_deal_key")
        .eq("user_id", account.id)
        .limit(5000)
        .then((result) => {
          pairHistoryMs = performance.now() - pairStartedAt;
          return result;
        }),
      accounts
        .from("deal_detective_daily_completions")
        .select("game_type")
        .eq("user_id", account.id)
        .eq("game_date", newZealandGameDate())
        .then((result) => {
          completionMs = performance.now() - completionStartedAt;
          return result;
        }),
    ]);
    if (pairHistory.error) throw pairHistory.error;

    const pairKeys = [...new Set((pairHistory.data ?? []).map((row: { left_deal_key: string; right_deal_key: string }) => (
      dealDetectivePairKey(row.left_deal_key, row.right_deal_key)
    )))];
    const totalMs = performance.now() - startedAt;
    const serverTiming = `auth;dur=${authMs.toFixed(1)}, pair_history;dur=${pairHistoryMs.toFixed(1)}, daily_completions;dur=${completionMs.toFixed(1)}, total;dur=${totalMs.toFixed(1)}`;
    console.info(JSON.stringify({
      level: "info",
      message: "daily game history loaded",
      route: "/api/deal-detective/history",
      pairCount: pairKeys.length,
      totalMs: Number(totalMs.toFixed(1)),
      stages: {
        auth: Number(authMs.toFixed(1)),
        pairHistory: Number(pairHistoryMs.toFixed(1)),
        dailyCompletions: Number(completionMs.toFixed(1)),
      },
    }));
    if (dailyCompletions.error) {
      if (/42P01|PGRST205|deal_detective_daily_completions/i.test(`${dailyCompletions.error.code ?? ""} ${dailyCompletions.error.message}`)) {
        return Response.json(
          { pair_keys: pairKeys, completed_game_types: [], game_date: newZealandGameDate(), daily_games_ready: false },
          { headers: { "Cache-Control": "no-store", "Server-Timing": serverTiming } },
        );
      }
      throw dailyCompletions.error;
    }
    const completedGameTypes = [...new Set((dailyCompletions.data ?? []).map((row: { game_type: string }) => row.game_type))];
    return Response.json(
      { pair_keys: pairKeys, completed_game_types: completedGameTypes, game_date: newZealandGameDate(), daily_games_ready: true },
      { headers: { "Cache-Control": "no-store", "Server-Timing": serverTiming } },
    );
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      message: "daily game history request failed",
      route: "/api/deal-detective/history",
      durationMs: Number((performance.now() - startedAt).toFixed(1)),
      error: error instanceof Error ? error.message : "Unknown error",
    }));
    return Response.json({ error: "Deal Detective history is unavailable right now." }, { status: 503 });
  }
}
