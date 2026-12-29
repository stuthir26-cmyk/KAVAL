// Gemini client with bounded retries, a hard timeout and a clear failure state.
// The API key is read server-side only (GEMINI_API_KEY). It never reaches the browser.

import type { CallCost } from "./types";
import { GoogleGenAI, ApiError, type Content, type GenerateContentConfig, type GenerateContentResponse } from "@google/genai";

export const DEFAULT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
export function getDefaultModel(): string {
  return process.env.GEMINI_MODEL || "gemini-3.5-flash";
}
const MAX_RETRIES = 3;

export class GeminiUnavailable extends Error {
  constructor(
    message: string,
    public status?: number,
    public retries = 0,
  ) {
    super(message);
  }
}

export interface Usage {
  prompt_tokens: number;
  output_tokens: number;
  calls: number;
  retries: number;
  /** One entry per answered call, in order. */
  log: CallCost[];
}
export const newUsage = (): Usage => ({ prompt_tokens: 0, output_tokens: 0, calls: 0, retries: 0, log: [] });

/** Paid-tier standard price, USD per 1M tokens: [input, output including thinking]. Checked 29 Dec 2026. */
const PRICES: Record<string, [number, number]> = {
  "gemini-3.5-flash": [1.5, 9],
  "gemini-3.5-flash-lite": [0.3, 2.5],
};
/** For a model missing from the table, the GEMINI_PRICE_* settings decide. */
function priceOf(model: string): [number, number] {
  return PRICES[model] ?? [Number(process.env.GEMINI_PRICE_IN_PER_M || 1.5), Number(process.env.GEMINI_PRICE_OUT_PER_M || 9)];
}
const callUsd = (c: { prompt_tokens: number; output_tokens: number }, model: string) => {
  const [priceIn, priceOut] = priceOf(model);
  return (c.prompt_tokens * priceIn + c.output_tokens * priceOut) / 1e6;
};
/** Rupees per US dollar. About 93 in late December 2026. */
export const inrPerUsd = () => Number(process.env.USD_TO_INR) || 93;
export const costUsd = (u: Usage, model = getDefaultModel()) => +callUsd(u, model).toFixed(5);
export const costInr = (u: Usage) => +u.log.reduce((sum, c) => sum + c.inr, 0).toFixed(4);

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

let client: GoogleGenAI | null = null;
function getClient() {
  if (!process.env.GEMINI_API_KEY) throw new GeminiUnavailable("GEMINI_API_KEY is not set on the server.");
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface CallOptions {
  usage: Usage;
  /** Demo switch: force a failure to show the fallback path. */
  simulate?: "429" | "timeout";
  model?: string;
  /** Per-call limits for a fast path (defaults: GEMINI_TIMEOUT_MS or 30 s, 3 retries). */
  timeoutMs?: number;
  maxRetries?: number;
}

/** One generateContent call with timeout, retries with backoff, and usage accounting. */
export async function generate(contents: Content[] | string, config: GenerateContentConfig, o: CallOptions): Promise<GenerateContentResponse> {
  const model = o.model ?? getDefaultModel();
  const timeoutMs = o.timeoutMs ?? Number(process.env.GEMINI_TIMEOUT_MS ?? 30000);
  const maxRetries = o.maxRetries ?? MAX_RETRIES;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      o.usage.retries++;
      await sleep(Math.min(8000, 1000 * 2 ** (attempt - 1)) + Math.random() * 300);
    }
    try {
      if (o.simulate === "429") throw new ApiError({ message: "Simulated 429 RESOURCE_EXHAUSTED (demo switch)", status: 429 });
      if (o.simulate === "timeout") throw new GeminiUnavailable("Simulated timeout (demo switch)", 504);
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const res = await getClient().models.generateContent({ model, contents, config: { temperature: 0.2, ...config, abortSignal: ac.signal } });
        o.usage.calls++;
        o.usage.prompt_tokens += res.usageMetadata?.promptTokenCount ?? 0;
        const out = (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0);
        o.usage.output_tokens += out;
        const call = { prompt_tokens: res.usageMetadata?.promptTokenCount ?? 0, output_tokens: out };
        o.usage.log.push({ ...call, inr: +(callUsd(call, model) * inrPerUsd()).toFixed(4) });
        return res;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err;
      const status = statusOf(err);
      if (err instanceof GeminiUnavailable && !err.status && !process.env.GEMINI_API_KEY) break; // no key: don't retry
      if (status === 400 || status === 401 || status === 403 || status === 404) break; // config problems: retrying won't help
    }
  }
  const status = statusOf(lastErr);
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new GeminiUnavailable(describe(status, msg, model), status, o.usage.retries);
}

export interface JsonCallOptions extends CallOptions {
  system: string;
  prompt: string;
  schema: object;
}

/** Structured JSON output; a malformed reply counts as a failed attempt and is retried once. */
export async function generateJson<T>(o: JsonCallOptions): Promise<T> {
  for (let i = 0; i < 2; i++) {
    const res = await generate(o.prompt, { systemInstruction: o.system, responseMimeType: "application/json", responseJsonSchema: o.schema }, o);
    const text = res.text;
    if (text) {
      try {
        return JSON.parse(text) as T;
      } catch {
        /* retry once */
      }
    }
    o.usage.retries++;
  }
  throw new GeminiUnavailable("Gemini returned malformed JSON twice.");
}

function statusOf(err: unknown): number | undefined {
  if (err instanceof ApiError) return err.status;
  if (err instanceof GeminiUnavailable) return err.status;
  return undefined;
}

function describe(status: number | undefined, msg: string, model: string): string {
  if (status === 429) return "Gemini rate limit or quota reached (HTTP 429) after retries.";
  if (status === 401 || status === 403) return "Gemini rejected the API key (check GEMINI_API_KEY).";
  if (status === 404) return `Gemini model "${model}" not found (set GEMINI_MODEL).`;
  if (status && status >= 500) return `Gemini service error (HTTP ${status}) after retries.`;
  return `Gemini call failed: ${msg.slice(0, 160)}`;
}
