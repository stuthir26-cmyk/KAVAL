// Load .env.local / .env into process.env (Next.js does this for the app, tsx does not).
// Imported first by scripts so modules that read settings at import time see them.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

for (const f of [".env.local", ".env"]) {
  const p = join(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
