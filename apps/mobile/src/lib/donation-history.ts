export interface DonationHistoryItem {
  id: string;
  donor_name: string | null;
  amount_milliunits: number;
  currency_code: string;
  donated_at: string;
}

export interface DonationHistoryResponse {
  donations: DonationHistoryItem[];
  total: number;
}

export interface PendingAppleDonation {
  transactionId: string;
  productId: string;
  signedTransaction: string;
  accountId: string | null;
  showName: boolean;
}

const PENDING_DONATIONS_STORAGE_KEY = "dd-support-donations-pending:v1";
const MAX_PENDING_DONATIONS = 8;

export async function loadDonationHistory(): Promise<DonationHistoryResponse> {
  const response = await fetch("/api/donations/apple", { cache: "no-store" });
  const payload = await response.json().catch(() => null) as Partial<DonationHistoryResponse> & { error?: string } | null;
  if (!response.ok) throw new Error(payload?.error ?? "Donation history is unavailable right now.");
  return {
    donations: Array.isArray(payload?.donations) ? payload.donations : [],
    total: typeof payload?.total === "number" ? Math.max(0, payload.total) : 0,
  };
}

export function readPendingAppleDonations(): PendingAppleDonation[] {
  if (typeof window === "undefined") return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(PENDING_DONATIONS_STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PendingAppleDonation => Boolean(
      item
      && typeof item === "object"
      && typeof item.transactionId === "string"
      && typeof item.productId === "string"
      && typeof item.signedTransaction === "string"
      && (item.accountId === null || typeof item.accountId === "string")
      && typeof item.showName === "boolean",
    )).slice(-MAX_PENDING_DONATIONS);
  } catch {
    return [];
  }
}

export function savePendingAppleDonation(donation: PendingAppleDonation): void {
  if (typeof window === "undefined") return;
  try {
    const donations = readPendingAppleDonations().filter((item) => item.transactionId !== donation.transactionId);
    window.localStorage.setItem(PENDING_DONATIONS_STORAGE_KEY, JSON.stringify([...donations, donation].slice(-MAX_PENDING_DONATIONS)));
  } catch {
    // A local retry is best-effort; the verified transaction is also sent immediately.
  }
}

export function removePendingAppleDonation(transactionId: string): void {
  if (typeof window === "undefined") return;
  try {
    const remaining = readPendingAppleDonations().filter((item) => item.transactionId !== transactionId);
    if (remaining.length === 0) window.localStorage.removeItem(PENDING_DONATIONS_STORAGE_KEY);
    else window.localStorage.setItem(PENDING_DONATIONS_STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore local storage failures; the server write remains authoritative.
  }
}

export async function recordAppleDonation(
  donation: PendingAppleDonation,
  options: { accessToken?: string | null; showName?: boolean } = {},
): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;
  const response = await fetch("/api/donations/apple", {
    method: "POST",
    cache: "no-store",
    headers,
    body: JSON.stringify({
      transactionId: donation.transactionId,
      productId: donation.productId,
      signedTransaction: donation.signedTransaction,
      showName: options.showName === true,
    }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(payload?.error ?? "We couldn’t add this tip to the donations history yet.");
  }
}

export function formatDonationAmount(amountMilliunits: number, currencyCode: string): string {
  const amount = amountMilliunits / 1000;
  try {
    return new Intl.NumberFormat("en-NZ", {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`;
  }
}

export function formatDonationAge(donatedAt: string, now = Date.now()): string {
  const timestamp = Date.parse(donatedAt);
  if (!Number.isFinite(timestamp)) return "";
  const elapsedMinutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (elapsedMinutes < 1) return "now";
  if (elapsedMinutes < 60) return `${elapsedMinutes}m`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours}h`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) return `${elapsedDays}d`;
  return new Intl.DateTimeFormat("en-NZ", { day: "numeric", month: "short" }).format(timestamp);
}
