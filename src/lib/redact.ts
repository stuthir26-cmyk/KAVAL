// Redaction runs before any text leaves the server for Gemini.
// Free-tier Gemini requests may be used by Google to improve products, so we strip
// anything that looks like a secret or personal data.

const RULES: [RegExp, string][] = [
  [/AIza[0-9A-Za-z_\-]{30,}/g, "[REDACTED_API_KEY]"],
  [/\b(?:sk|pk|ghp|gho|xox[abp])[-_][0-9A-Za-z_\-]{10,}/g, "[REDACTED_TOKEN]"],
  [/Bearer\s+[A-Za-z0-9._\-]{10,}/gi, "Bearer [REDACTED]"],
  [/\b(password|passwd|secret|token|api[_-]?key)\s*[=:]\s*\S+/gi, "$1=[REDACTED]"],
  [/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]"],
  [/\b(?:\d[ -]?){13,16}\b/g, "[REDACTED_CARD]"],
  [/\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g, "[REDACTED_JWT]"],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  return out;
}

export function redactCount(text: string): number {
  let n = 0;
  for (const [re] of RULES) n += (text.match(re) ?? []).length;
  return n;
}
