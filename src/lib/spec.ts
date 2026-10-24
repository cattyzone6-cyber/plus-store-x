// API definitions ("specs") from the coder's library (boti.ghawi.app): a provider or a payment
// API described as JSON — endpoints, auth and where each value sits in the response — so a
// new API needs no code. Everything here is pure (no I/O) so it is easy to test.

export type SpecMethod = 'GET' | 'POST' | 'PUT';

export type SpecAuth =
  | { type: 'header'; name: string; format: string }
  | { type: 'query'; name: string }
  | { type: 'none' };

export interface SpecEndpoint {
  method: SpecMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** path of the array to iterate (list endpoints) */
  list?: string;
  /** our field → JSON path (relative to each list item, else to the body) */
  map: Record<string, string>;
}

interface SpecBase {
  kind: 'provider' | 'payment';
  id: string;
  name: string;
  version: number;
  base_url?: string;
  auth: SpecAuth;
}

export interface ProviderSpec extends SpecBase {
  kind: 'provider';
  endpoints: {
    balance?: SpecEndpoint;
    products: SpecEndpoint;
    order: SpecEndpoint;
    status?: SpecEndpoint;
  };
  status_map: { delivered: string[]; pending: string[]; failed: string[] };
  price_currency?: string;
  requires?: { key: string; label_en?: string; label_ar?: string }[];
}

export interface PaymentSpec extends SpecBase {
  kind: 'payment';
  create: SpecEndpoint;
  status?: SpecEndpoint;
  status_map: { paid: string[]; pending: string[]; expired: string[]; failed: string[] };
  webhook?: {
    signature: { type: 'hmac-sha256' | 'hmac-sha512' | 'none'; header?: string; encoding?: 'hex' | 'base64' };
    map: { id: string; status: string };
  };
}

export type ApiSpec = ProviderSpec | PaymentSpec;

export const SPEC_ID_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

// ─────────────────────────────────────────────────────────────────────────────
// JSON path subset: "$", "$.a.b[0].c"
// ─────────────────────────────────────────────────────────────────────────────

type Seg = string | number;

/** Parse "$.a.b[0].c" → ['a','b',0,'c']; null when the path is not in the subset. */
export function parsePath(path: string): Seg[] | null {
  if (typeof path !== 'string' || !path.startsWith('$')) return null;
  const out: Seg[] = [];
  const re = /\.([A-Za-z0-9_-]+)|\[(\d+)\]/y;
  let i = 1;
  while (i < path.length) {
    re.lastIndex = i;
    const m = re.exec(path);
    if (!m) return null;
    out.push(m[1] !== undefined ? m[1] : Number(m[2]));
    i = re.lastIndex;
  }
  return out;
}

/** Value at a JSON path (undefined when missing or the path is invalid). */
export function getPath(root: unknown, path: string): unknown {
  const segs = parsePath(path);
  if (!segs) return undefined;
  let cur: unknown = root;
  for (const s of segs) {
    if (cur == null) return undefined;
    if (typeof s === 'number') {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[s];
    } else {
      if (typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[s];
    }
  }
  return cur;
}

/** Apply a map: our field → value from `root`. */
export function mapFields(root: unknown, map: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(map ?? {})) out[k] = getPath(root, p);
  return out;
}

/** Items of a list endpoint (empty when the list path is missing or not an array). */
export function listItems(body: unknown, ep: SpecEndpoint): unknown[] {
  const v = ep.list ? getPath(body, ep.list) : body;
  return Array.isArray(v) ? v : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Templates "{var}"
// ─────────────────────────────────────────────────────────────────────────────

export type SpecVars = Record<string, string | number | boolean | null | undefined>;

/** Replace {var} in a string. `encode` URL-encodes each value (for paths). Unknown vars → ''. */
export function fillTemplate(tpl: string, vars: SpecVars, encode = false): string {
  return tpl.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => {
    const v = vars[name];
    const s = v == null ? '' : String(v);
    return encode ? encodeURIComponent(s) : s;
  });
}

/**
 * Fill a JSON body template. A string that is exactly "{var}" takes the raw value (numbers stay
 * numbers); other strings are filled as text; objects and arrays are filled recursively.
 */
export function fillBody(tpl: unknown, vars: SpecVars): unknown {
  if (typeof tpl === 'string') {
    const whole = tpl.match(/^\{([A-Za-z0-9_]+)\}$/);
    if (whole) return vars[whole[1]] ?? null;
    return fillTemplate(tpl, vars);
  }
  if (Array.isArray(tpl)) return tpl.map((x) => fillBody(x, vars));
  if (tpl && typeof tpl === 'object') {
    return Object.fromEntries(Object.entries(tpl as Record<string, unknown>).map(([k, v]) => [k, fillBody(v, vars)]));
  }
  return tpl;
}

// ─────────────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────────────

export interface BuiltRequest {
  method: SpecMethod;
  /** path relative to the base URL (no leading slash: keeps a base path like /api) */
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: unknown;
}

/** Build one request from an endpoint, the template vars and the API token. */
export function buildRequest(spec: Pick<ApiSpec, 'auth'>, ep: SpecEndpoint, vars: SpecVars, token: string): BuiltRequest {
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(ep.query ?? {})) {
    const filled = fillTemplate(String(v), vars);
    if (filled !== '') query[k] = filled;
  }
  const headers: Record<string, string> = {};
  if (spec.auth.type === 'header') headers[spec.auth.name] = fillTemplate(spec.auth.format, { ...vars, token });
  if (spec.auth.type === 'query') query[spec.auth.name] = token;
  const req: BuiltRequest = { method: ep.method, path: fillTemplate(ep.path, vars, true).replace(/^\/+/, ''), query, headers };
  if (ep.body !== undefined && ep.method !== 'GET') req.body = fillBody(ep.body, vars);
  return req;
}

/** Full URL of a built request: base URL + path + query. */
export function requestUrl(baseUrl: string, req: Pick<BuiltRequest, 'path' | 'query'>): string {
  const url = new URL(req.path, baseUrl.replace(/\/+$/, '') + '/');
  for (const [k, v] of Object.entries(req.query)) url.searchParams.set(k, v);
  return url.toString();
}

// ─────────────────────────────────────────────────────────────────────────────
// Values
// ─────────────────────────────────────────────────────────────────────────────

/** Which status_map key a provider / gateway status belongs to (case-insensitive), or null. */
export function mapStatus<K extends string>(statusMap: Record<K, string[]>, value: unknown): K | null {
  if (value == null) return null;
  const v = String(value).trim().toLowerCase();
  for (const [k, list] of Object.entries(statusMap) as [K, string[]][]) {
    if ((list ?? []).some((x) => String(x).trim().toLowerCase() === v)) return k;
  }
  return null;
}

/** Number from a number or numeric string ("12.50", "1,200.5"); null otherwise. */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, '').trim());
    return isFinite(n) ? n : null;
  }
  return null;
}

/** Delivered items as strings: an array (objects become "key: value" lines) or one string. */
export function toItems(v: unknown): string[] {
  if (v == null) return [];
  const one = (x: unknown): string =>
    typeof x === 'string' ? x
      : x && typeof x === 'object' ? Object.entries(x as Record<string, unknown>).map(([k, val]) => `${k}: ${val}`).join('\n')
        : String(x);
  return (Array.isArray(v) ? v.map(one) : [one(v)]).map((s) => s.trim()).filter(Boolean);
}

// ─────────────────────────────────────────────────────────────────────────────
// Webhook signatures
// ─────────────────────────────────────────────────────────────────────────────

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(buf: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC of the raw body, hex or base64. */
export async function hmacSignature(algo: 'hmac-sha256' | 'hmac-sha512', secret: string, rawBody: string, encoding: 'hex' | 'base64' = 'hex'): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: algo === 'hmac-sha512' ? 'SHA-512' : 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  return encoding === 'base64' ? toBase64(sig) : toHex(sig);
}

/**
 * Check a webhook signature over the RAW body. Type 'none' is never "verified": the caller then
 * re-reads the payment from the API instead of trusting the body.
 */
export async function verifyWebhookSignature(
  sig: NonNullable<PaymentSpec['webhook']>['signature'],
  rawBody: string,
  headerValue: string | null,
  secret: string | null,
): Promise<boolean> {
  if (sig.type === 'none' || !secret || !headerValue) return false;
  const want = await hmacSignature(sig.type, secret, rawBody, sig.encoding ?? 'hex');
  const got = headerValue.trim().replace(/^sha(256|512)=/i, '');
  return sig.encoding === 'base64' ? sameString(want, got) : sameString(want, got.toLowerCase());
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

export type SpecCheck<T> = { ok: true; spec: T } | { ok: false; errors: string[] };

const METHODS: SpecMethod[] = ['GET', 'POST', 'PUT'];

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function checkEndpoint(name: string, ep: unknown, required: string[], errors: string[], opts: { list?: boolean } = {}): void {
  if (!isObj(ep)) return void errors.push(`${name}: missing`);
  if (!METHODS.includes(ep.method as SpecMethod)) errors.push(`${name}.method must be GET, POST or PUT`);
  if (typeof ep.path !== 'string' || !ep.path) errors.push(`${name}.path is required`);
  if (ep.query !== undefined && (!isObj(ep.query) || Object.values(ep.query).some((v) => typeof v !== 'string'))) errors.push(`${name}.query must map names to strings`);
  if (opts.list && (typeof ep.list !== 'string' || !parsePath(ep.list))) errors.push(`${name}.list must be a JSON path like "$.data"`);
  if (ep.list !== undefined && !opts.list && (typeof ep.list !== 'string' || !parsePath(ep.list))) errors.push(`${name}.list is not a valid JSON path`);
  if (!isObj(ep.map)) return void errors.push(`${name}.map is required`);
  for (const k of required) if (typeof ep.map[k] !== 'string') errors.push(`${name}.map.${k} is required`);
  for (const [k, p] of Object.entries(ep.map)) if (typeof p !== 'string' || !parsePath(p)) errors.push(`${name}.map.${k}: "${String(p)}" is not a JSON path like "$.id"`);
}

function checkStatusMap(v: unknown, keys: string[], errors: string[]): void {
  if (!isObj(v)) return void errors.push('status_map is required');
  for (const k of keys) {
    const list = v[k];
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) errors.push(`status_map.${k} must be a list of status names`);
  }
}

function checkCommon(v: Record<string, unknown>, errors: string[]): void {
  if (typeof v.id !== 'string' || !SPEC_ID_RE.test(v.id)) errors.push('id must be 2-31 characters: a-z, 0-9 and -');
  if (typeof v.name !== 'string' || !v.name.trim()) errors.push('name is required');
  if (!Number.isInteger(v.version) || (v.version as number) < 1) errors.push('version must be a whole number ≥ 1');
  if (v.base_url !== undefined) {
    try {
      const u = new URL(String(v.base_url));
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    } catch {
      errors.push('base_url must be an http(s) URL');
    }
  }
  const a = v.auth;
  if (!isObj(a)) errors.push('auth is required');
  else if (a.type === 'header') {
    if (typeof a.name !== 'string' || !a.name) errors.push('auth.name is required');
    if (typeof a.format !== 'string' || !a.format.includes('{token}')) errors.push('auth.format must contain {token}');
  } else if (a.type === 'query') {
    if (typeof a.name !== 'string' || !a.name) errors.push('auth.name is required');
  } else if (a.type !== 'none') errors.push('auth.type must be header, query or none');
}

/** Validate any spec (provider or payment). */
export function validateSpec(input: unknown): SpecCheck<ApiSpec> {
  let v = input;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return { ok: false, errors: ['Not valid JSON'] };
    }
  }
  if (!isObj(v)) return { ok: false, errors: ['The definition must be a JSON object'] };
  const errors: string[] = [];
  checkCommon(v, errors);

  if (v.kind === 'provider') {
    const eps = v.endpoints;
    if (!isObj(eps)) errors.push('endpoints is required');
    else {
      checkEndpoint('endpoints.products', eps.products, ['id', 'name', 'price'], errors, { list: true });
      checkEndpoint('endpoints.order', eps.order, ['order_id', 'status'], errors);
      if (eps.balance !== undefined) checkEndpoint('endpoints.balance', eps.balance, ['amount'], errors);
      if (eps.status !== undefined) checkEndpoint('endpoints.status', eps.status, ['status'], errors);
    }
    checkStatusMap(v.status_map, ['delivered', 'pending', 'failed'], errors);
    if (v.price_currency !== undefined && (typeof v.price_currency !== 'string' || !/^[A-Za-z]{3}$/.test(v.price_currency))) errors.push('price_currency must be a 3-letter code like USD');
    if (v.requires !== undefined) {
      if (!Array.isArray(v.requires)) errors.push('requires must be a list');
      else v.requires.forEach((r, i) => {
        if (!isObj(r) || typeof r.key !== 'string' || !/^[a-z][a-z0-9_]{0,30}$/.test(r.key)) errors.push(`requires[${i}].key must be like "email"`);
      });
    }
  } else if (v.kind === 'payment') {
    checkEndpoint('create', v.create, ['id'], errors);
    if (v.status !== undefined) checkEndpoint('status', v.status, ['status'], errors);
    checkStatusMap(v.status_map, ['paid', 'pending', 'expired', 'failed'], errors);
    if (v.webhook !== undefined) {
      const w = v.webhook;
      if (!isObj(w) || !isObj(w.signature) || !['hmac-sha256', 'hmac-sha512', 'none'].includes(String(w.signature.type))) errors.push('webhook.signature.type must be hmac-sha256, hmac-sha512 or none');
      else {
        if (w.signature.type !== 'none' && (typeof w.signature.header !== 'string' || !w.signature.header)) errors.push('webhook.signature.header is required');
        if (w.signature.encoding !== undefined && !['hex', 'base64'].includes(String(w.signature.encoding))) errors.push('webhook.signature.encoding must be hex or base64');
        if (!isObj(w.map) || typeof w.map.id !== 'string' || typeof w.map.status !== 'string' || !parsePath(w.map.id) || !parsePath(w.map.status)) errors.push('webhook.map needs id and status JSON paths');
      }
      if (!v.status && isObj(w) && isObj(w.signature) && w.signature.type === 'none') errors.push('an unsigned webhook needs a status endpoint (the payment is re-checked through it)');
    }
  } else {
    errors.push('kind must be provider or payment');
  }

  return errors.length ? { ok: false, errors } : { ok: true, spec: v as unknown as ApiSpec };
}

export function validateProviderSpec(input: unknown): SpecCheck<ProviderSpec> {
  const r = validateSpec(input);
  if (!r.ok) return r;
  return r.spec.kind === 'provider' ? { ok: true, spec: r.spec } : { ok: false, errors: ['This is a payment definition, not a provider'] };
}

export function validatePaymentSpec(input: unknown): SpecCheck<PaymentSpec> {
  const r = validateSpec(input);
  if (!r.ok) return r;
  return r.spec.kind === 'payment' ? { ok: true, spec: r.spec } : { ok: false, errors: ['This is a provider definition, not a payment method'] };
}

/** Library listing → valid specs. Accepts an array, or {specs|adapters|items|library: [...]}, items being specs or {spec}. */
export function parseLibrary(body: unknown): ApiSpec[] {
  const arr = Array.isArray(body) ? body
    : isObj(body) ? (body.specs ?? body.adapters ?? body.items ?? body.library ?? []) : [];
  if (!Array.isArray(arr)) return [];
  const out: ApiSpec[] = [];
  for (const it of arr) {
    let cand: unknown = isObj(it) && it.spec !== undefined ? it.spec : it;
    if (typeof cand === 'string') {
      try { cand = JSON.parse(cand); } catch { continue; }
    }
    const r = validateSpec(cand);
    if (r.ok) out.push(r.spec);
  }
  return out;
}
