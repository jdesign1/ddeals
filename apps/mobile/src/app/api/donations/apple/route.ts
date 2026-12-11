import { isAppleTipProductId } from "@/lib/apple-tip-products";
import { cleanPublicProfileField, containsPublicProfileContactDetails } from "@/lib/public-profile-fields";
import { getAuthenticatedAccount, requireAccountsAdmin } from "@/lib/accounts-server";
import {
  AppleSubscriptionConfigurationError,
  createAppleSignedDataVerifier,
  getAppleSubscriptionConfig,
  isValidJws,
} from "@/lib/apple-subscription-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const PUBLIC_HISTORY_HEADERS = NO_STORE_HEADERS;
const MAX_REQUEST_BYTES = 140_000;
const HISTORY_LIMIT = 50;

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: NO_STORE_HEADERS });
}

export async function GET() {
  try {
    const { data, count, error } = await requireAccountsAdmin()
      .from("support_donations")
      .select("id,donor_name,amount_milliunits,currency_code,donated_at", { count: "exact" })
      .is("refunded_at", null)
      .eq("environment", "Production")
      .order("donated_at", { ascending: false })
      .limit(HISTORY_LIMIT);

    if (error) throw error;
    return Response.json({
      total: count ?? 0,
      donations: (data ?? []).map((donation: {
        id: string;
        donor_name: string | null;
        amount_milliunits: number | string;
        currency_code: string;
        donated_at: string;
      }) => ({
        id: donation.id,
        donor_name: donation.donor_name,
        amount_milliunits: Number(donation.amount_milliunits),
        currency_code: donation.currency_code,
        donated_at: donation.donated_at,
      })),
    }, { headers: PUBLIC_HISTORY_HEADERS });
  } catch (error) {
    console.error("Donation history could not be loaded.", error instanceof Error ? error.message : "Unknown error");
    return jsonError("Donation history is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) return jsonError("That Apple tip could not be recorded.", 413);

  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_REQUEST_BYTES) {
          await reader.cancel();
          return jsonError("That Apple tip could not be recorded.", 413);
        }
        chunks.push(value);
      }
    } catch {
      return jsonError("A verified Apple tip is required.", 400);
    }
  }
  const bodyBytes = new Uint8Array(totalBytes);
  let bodyOffset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, bodyOffset);
    bodyOffset += chunk.byteLength;
  }
  const rawBody = new TextDecoder().decode(bodyBytes);

  let body: { transactionId?: unknown; productId?: unknown; signedTransaction?: unknown; showName?: unknown };
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid payload");
    body = parsed as { transactionId?: unknown; productId?: unknown; signedTransaction?: unknown; showName?: unknown };
  } catch {
    return jsonError("A verified Apple tip is required.", 400);
  }
  if (!isValidJws(body.signedTransaction)) return jsonError("A verified Apple tip is required.", 400);

  const showName = body.showName === true;
  const token = getBearerToken(request);

  try {
    const account = token ? await getAuthenticatedAccount(token) : null;
    if (showName && (!account || account.is_anonymous)) {
      return jsonError("Sign in with a full profile before showing your name in the donations history.", 403);
    }

    const config = getAppleSubscriptionConfig();
    const verifier = createAppleSignedDataVerifier(config);
    let transaction;
    try {
      transaction = await verifier.verifyAndDecodeTransaction(body.signedTransaction);
    } catch {
      return jsonError("We couldn’t verify this Apple tip.", 422);
    }

    if (!transaction.productId || !isAppleTipProductId(transaction.productId)) {
      return jsonError("This Apple purchase is not a supported tip.", 422);
    }
    if (body.transactionId !== transaction.transactionId || body.productId !== transaction.productId) {
      return jsonError("The Apple transaction details did not match the signed purchase.", 422);
    }
    if (
      !transaction.transactionId
      || typeof transaction.price !== "number"
      || !Number.isSafeInteger(transaction.price)
      || transaction.price <= 0
      || typeof transaction.currency !== "string"
      || !/^[A-Z]{3}$/.test(transaction.currency)
      || typeof transaction.purchaseDate !== "number"
      || !Number.isFinite(transaction.purchaseDate)
      || transaction.revocationDate
    ) {
      return jsonError("Apple did not return a valid, completed tip transaction.", 422);
    }

    const transactionAccountId = transaction.appAccountToken?.toLowerCase() ?? null;
    if (transactionAccountId && account && transactionAccountId !== account.id.toLowerCase()) {
      return jsonError("This Apple tip is linked to a different Dodgy Deal account.", 403);
    }
    const verifiedAccountId = account && transactionAccountId === account.id.toLowerCase() ? account.id : null;
    if (showName && !verifiedAccountId) {
      return jsonError("This tip isn’t linked to your signed-in account, so your name can’t be shown.", 403);
    }

    const accounts = requireAccountsAdmin();
    let donorName: string | null = null;
    if (showName && account && verifiedAccountId) {
      const { data: profile, error: profileError } = await accounts
        .from("profiles")
        .select("full_name")
        .eq("id", account.id)
        .maybeSingle();
      if (profileError) throw profileError;
      const cleanName = cleanPublicProfileField(profile?.full_name, 80);
      if (cleanName && !containsPublicProfileContactDetails(cleanName)) donorName = cleanName;
    }

    const environment = String(transaction.environment ?? config.environment);
    if (!["Production", "Sandbox", "Xcode", "LocalTesting"].includes(environment)) {
      return jsonError("Apple returned an unsupported transaction environment.", 422);
    }
    if (environment !== "Production") {
      return Response.json({ ok: true, recorded: false }, { headers: NO_STORE_HEADERS });
    }

    const { data: latestEvents, error: eventsError } = await accounts
      .from("subscription_events")
      .select("event_type,received_at")
      .eq("provider", "apple_app_store")
      .eq("provider_transaction_id", transaction.transactionId)
      .in("event_type", ["REFUND", "REVOKE", "REFUND_REVERSED"])
      .order("received_at", { ascending: false })
      .limit(1);
    if (eventsError) throw eventsError;
    if (latestEvents?.[0]?.event_type === "REFUND" || latestEvents?.[0]?.event_type === "REVOKE") {
      return Response.json({ ok: true, recorded: false }, { headers: NO_STORE_HEADERS });
    }

    const { error } = await accounts.from("support_donations").upsert({
      provider_transaction_id: transaction.transactionId,
      donor_account_id: verifiedAccountId,
      product_id: transaction.productId,
      amount_milliunits: transaction.price,
      currency_code: transaction.currency,
      donor_name: donorName,
      donated_at: new Date(transaction.purchaseDate).toISOString(),
      environment,
    }, { onConflict: "provider_transaction_id", ignoreDuplicates: true });
    if (error) throw error;

    return Response.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AppleSubscriptionConfigurationError) {
      console.error("Donation recording configuration is incomplete.", error.message);
    } else {
      console.error("Verified Apple tip could not be recorded.", error instanceof Error ? error.message : "Unknown error");
    }
    return jsonError("Your tip went through with Apple, but it couldn’t be added to the donations history yet.", 503);
  }
}
