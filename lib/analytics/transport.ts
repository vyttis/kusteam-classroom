import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PRODUCTS, type Period, type ProductId, type WebEvent } from "./contract";

export const HUB_ORIGIN = "https://komanda.kusteam.app";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

export class AnalyticsInputError extends Error {
  constructor(public readonly status = 400) { super("invalid_analytics_request"); }
}

function message(product: ProductId, timestamp: string, method: string, url: string, body: string): string {
  const parsed = new URL(url);
  return ["v1", product, timestamp, method.toUpperCase(), parsed.pathname + parsed.search, createHash("sha256").update(body).digest("hex")].join("\n");
}

export function signHeaders(options: { product: ProductId; secret: string; method: string; url: string; body?: string; now?: number }): Record<string, string> {
  if (options.secret.length < 32) throw new Error("analytics_key_not_configured");
  const timestamp = String(Math.floor((options.now ?? Date.now()) / 1000));
  return {
    "x-kusteam-product": options.product,
    "x-kusteam-timestamp": timestamp,
    "x-kusteam-signature": createHmac("sha256", options.secret).update(message(options.product, timestamp, options.method, options.url, options.body ?? "")).digest("hex"),
  };
}

export function verifySignedRequest(request: Request, options: { product: ProductId; secret: string; body?: string; now?: number }): boolean {
  if (options.secret.length < 32 || request.headers.get("x-kusteam-product") !== options.product) return false;
  const timestamp = request.headers.get("x-kusteam-timestamp") ?? "";
  const signature = request.headers.get("x-kusteam-signature") ?? "";
  if (!/^\d{10,11}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(Math.floor((options.now ?? Date.now()) / 1000) - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", options.secret).update(message(options.product, timestamp, request.method, request.url, options.body ?? "")).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function parsePeriod(url: string): Period {
  const query = new URL(url).searchParams;
  if ([...query.keys()].some(key => key !== "from" && key !== "to") || query.getAll("from").length !== 1 || query.getAll("to").length !== 1) throw new AnalyticsInputError();
  const from = query.get("from")!, to = query.get("to")!;
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  if (!iso.test(from) || !iso.test(to)) throw new AnalyticsInputError();
  const start = Date.parse(from), end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || new Date(start).toISOString() !== from || new Date(end).toISOString() !== to || end <= start || end - start > 366 * 86400000) throw new AnalyticsInputError();
  return { from, to };
}

/** Enforces the limit while reading, not only after allocating an unbounded body. */
export async function readLimitedBody(request: Pick<Request, "headers" | "body">, limit = 2048): Promise<string> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw new AnalyticsInputError(413);
  if (!request.body) return "";
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new AnalyticsInputError(413); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally { reader.releaseLock(); }
}

type BrowserEvent = Omit<WebEvent, "schemaVersion" | "product" | "environment" | "occurredAt">;
export function parseBrowserEvent(raw: unknown, routes: readonly string[]): BrowserEvent {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AnalyticsInputError();
  const v = raw as Record<string, unknown>;
  const keys = ["eventId", "eventName", "routeKey", "locale", "device", "referrerKind", "targetProduct"];
  if (Object.keys(v).some(k => !keys.includes(k)) || typeof v.eventId !== "string" || !UUID.test(v.eventId) || typeof v.routeKey !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(v.routeKey) || !routes.includes(v.routeKey)) throw new AnalyticsInputError();
  const member = (value: unknown, values: readonly string[]) => typeof value === "string" && values.includes(value);
  if (!member(v.eventName, ["page_view", "activity_open"]) || !member(v.locale, ["lt", "en", "unknown"]) || !member(v.device, ["desktop", "mobile", "tablet", "unknown"]) || !member(v.referrerKind, ["direct", "internal", "search", "social", "other"])) throw new AnalyticsInputError();
  if (v.eventName === "activity_open" ? !PRODUCTS.includes(v.targetProduct as ProductId) : v.targetProduct !== undefined) throw new AnalyticsInputError();
  return v as BrowserEvent;
}

const buckets = new Map<string, { minute: number; count: number }>();
function acceptRate(request: Request, secret: string, now: number): boolean {
  const minute = Math.floor(now / 60000);
  const address = (request.headers.get("x-forwarded-for") ?? "unknown").split(",", 1)[0].slice(0, 100);
  const key = createHmac("sha256", secret).update(`${minute}:${address}`).digest("hex");
  for (const [k, bucket] of buckets) if (bucket.minute < minute) buckets.delete(k);
  if (!buckets.has(key) && buckets.size >= 2000) return false;
  const bucket = buckets.get(key) ?? { minute, count: 0 };
  bucket.count++; buckets.set(key, bucket);
  return bucket.count <= 600; // one school NAT can contain a whole class
}

/** Lossy browser telemetry is deliberately separate from authoritative activity records. */
export async function relayPageview(request: Request, options: {
  product: ProductId; secret?: string; hub?: string; enabled: boolean;
  environment: "production" | "test"; routes: readonly string[];
  targetProducts?: readonly ProductId[];
  fetcher?: typeof fetch; now?: number;
}): Promise<Response> {
  const empty = () => new Response(null, { status: 204, headers: NO_STORE });
  if (!options.enabled || options.environment !== "production" || !options.secret || options.secret.length < 32) return empty();
  if (request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") return empty();
  const origin = request.headers.get("origin"), site = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== new URL(request.url).origin) || (origin === null && site !== "same-origin") || (site !== null && site !== "same-origin")) return new Response(null, { status: 403, headers: NO_STORE });
  if ((request.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") return new Response(null, { status: 415, headers: NO_STORE });
  const now = options.now ?? Date.now();
  if (!acceptRate(request, options.secret, now)) return new Response(null, { status: 429, headers: NO_STORE });
  let event: WebEvent;
  try {
    event = { ...parseBrowserEvent(JSON.parse(await readLimitedBody(request)), options.routes), schemaVersion: 1, product: options.product, environment: "production", occurredAt: new Date(now).toISOString() };
    if (event.eventName === "activity_open" && !(options.targetProducts ?? []).includes(event.targetProduct!)) throw new AnalyticsInputError();
  } catch (error) { return new Response(null, { status: error instanceof AnalyticsInputError ? error.status : 400, headers: NO_STORE }); }
  if ((options.hub ?? HUB_ORIGIN).replace(/\/$/, "") !== HUB_ORIGIN) return empty();
  const url = `${HUB_ORIGIN}/api/analytics/ingest`, body = JSON.stringify(event);
  try {
    const response = await (options.fetcher ?? fetch)(url, { method: "POST", body, headers: { "Content-Type": "application/json", ...signHeaders({ product: options.product, secret: options.secret, method: "POST", url, body, now }) }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(1800) });
    if (!response.ok) console.warn("analytics_delivery_failed", { product: options.product, status: response.status });
  } catch { console.warn("analytics_delivery_failed", { product: options.product }); }
  return empty();
}
