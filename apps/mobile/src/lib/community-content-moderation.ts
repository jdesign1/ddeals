export type CommunityContentDecision = "allow" | "flag" | "block";

export interface CommunityContentModerationResult {
  decision: CommunityContentDecision;
  labels: string[];
  provider: "rules_v3";
}

// Soft signals are retained in moderation metadata for auditing, but they do
// not stop a tip from publishing. Only high-confidence block rules decline it.
const BLOCK_RULES: Array<{ label: string; pattern: RegExp }> = [
  { label: "contact_details", pattern: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/i },
  { label: "contact_details", pattern: /\b[\w.+-]+\s*(?:\[at\]|\(at\)|\s+at\s+)\s*[\w-]+\s*(?:\[dot\]|\(dot\)|\s+dot\s+)\s*(?:com|net|org|co\s*(?:\.|\[dot\]|\s+dot\s+)\s*nz|nz)\b/i },
  { label: "contact_details", pattern: /(?:^|\s)(?:0(?:2[01279]|[3-9])|\+64\s?(?:2[01279]|[3-9]))[\s().-]*\d{3}[\s().-]*\d{4}(?:\s|$)/i },
  { label: "contact_details", pattern: /(?:^|\s)(?:0800|0508)[\s().-]*\d{3}[\s().-]*\d{3}(?:\s|$)/i },
  { label: "abusive_language", pattern: /\b(?:fuck(?:ing|ed|er)?|shit(?:ty)?|cunt|bitch|asshole|bastard)\b/i },
  { label: "explicit_content", pattern: /\b(?:porn(?:ography)?|nudes?|onlyfans|blowjob|handjob)\b/i },
  { label: "violent_threat", pattern: /\b(?:kill|hurt|attack|shoot|stab|bomb|burn)\s+(?:you|them|him|her|staff|someone|the\s+store)\b/i },
  { label: "violent_threat", pattern: /\b(?:i|we)\s+(?:will|shall|am\s+going\s+to|are\s+going\s+to)\s+(?:kill|hurt|attack|shoot|stab|bomb|burn)\b/i },
  { label: "self_harm", pattern: /\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|thinking\s+about\s+suicide)\b/i },
  { label: "repeated_content", pattern: /(\S+)(?:\s+\1){3,}/i },
  { label: "repeated_characters", pattern: /(.)\1{8,}/ },
];

const FLAG_RULES: Array<{ label: string; pattern: RegExp }> = [
  { label: "accusation", pattern: /\b(?:scam|fraud(?:ulent)?|thief|stole|stealing|criminal|illegal|lawsuit|sue|police|liar|fake)\b/i },
  { label: "discrimination", pattern: /\b(?:racist|sexist|homophob(?:ic|ia)|discriminat(?:e|ion)|hate\s+group)\b/i },
  { label: "promotion", pattern: /\b(?:buy\s+now|click\s+here|visit\s+my|promo(?:tion)?\s+code|affiliate|sponsored|dm\s+me)\b/i },
  { label: "excessive_punctuation", pattern: /[!?]{4,}/ },
  { label: "address_reference", pattern: /\b\d{1,4}\s+[A-Za-z][\w-]{2,}\s+(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|court|ct|way|place|pl)\b/i },
  { label: "social_handle", pattern: /(?:^|\s)@[a-z0-9_.]{3,}/i },
  { label: "ambiguous_language", pattern: /\b(?:dick|cock|pussy|slut|whore|xxx)\b/i },
];

const EXTERNAL_LINK_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>]+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|info|biz|app|io|nz|co\.nz)(?:\/[^\s<>]*)?/gi;
// Retailer links can substantiate a tip; unrelated sites remain blocked.
const ALLOWED_RETAILER_HOSTS = [
  "newworld.co.nz",
  "paknsave.co.nz",
  "woolworths.co.nz",
  "foursquare.co.nz",
  "supervalue.co.nz",
  "chemistwarehouse.co.nz",
];

function normalizeBody(body: string): string {
  return body
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function moderationMatchText(body: string): string {
  return body.toLowerCase().replace(/[013457]/g, (character) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" })[character] ?? character);
}

function uniqueLabels(labels: string[]): string[] {
  return [...new Set(labels)];
}

function containsUnapprovedLink(body: string): boolean {
  for (const match of body.matchAll(EXTERNAL_LINK_PATTERN)) {
    const rawValue = match[0].replace(/[.,!?;:)\]}]+$/g, "");
    const candidate = /^https?:\/\//i.test(rawValue) ? rawValue : `https://${rawValue}`;
    try {
      const host = new URL(candidate).hostname.toLowerCase();
      if (!ALLOWED_RETAILER_HOSTS.some((retailer) => host === retailer || host.endsWith(`.${retailer}`))) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function moderateCommunityNoteBody(body: string | null): CommunityContentModerationResult {
  const normalized = body ? normalizeBody(body) : "";
  if (!normalized) return { decision: "allow", labels: [], provider: "rules_v3" };
  const matchText = moderationMatchText(normalized);

  const blockLabels = BLOCK_RULES.filter(({ pattern }) => pattern.test(normalized) || pattern.test(matchText)).map(({ label }) => label);
  if (containsUnapprovedLink(normalized) || containsUnapprovedLink(matchText)) blockLabels.push("external_link");
  if (blockLabels.length > 0) {
    return { decision: "block", labels: uniqueLabels(blockLabels), provider: "rules_v3" };
  }

  const flagLabels = FLAG_RULES.filter(({ pattern }) => pattern.test(normalized) || pattern.test(matchText)).map(({ label }) => label);
  if (normalized.length >= 24) {
    const letters = [...normalized].filter((character) => /[A-Za-z]/.test(character));
    const uppercaseLetters = letters.filter((character) => character === character.toUpperCase());
    if (letters.length >= 12 && uppercaseLetters.length / letters.length >= 0.8) flagLabels.push("excessive_caps");
  }

  const labels = uniqueLabels(flagLabels);
  return {
    decision: labels.length > 0 ? "flag" : "allow",
    labels,
    provider: "rules_v3",
  };
}
