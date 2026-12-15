// Client of the store API (src/web/api.ts). Same-origin, cookie session.

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(`/api/store${path}`, {
      method,
      credentials: 'same-origin',
      headers: method === 'POST' ? { 'content-type': 'application/json' } : {},
      body: method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError('NETWORK', '', 0);
  }
  const json = (await res.json().catch(() => ({ ok: false, error: `HTTP_${res.status}` }))) as { ok?: boolean; error?: string; message?: string } & Record<string, unknown>;
  if (!res.ok || json.ok === false) {
    // the account belongs to another market's site: go there
    if (json.error === 'WRONG_MARKET' && typeof json.redirect === 'string') {
      location.href = `${json.redirect}${location.pathname}${location.search}`;
    }
    throw new ApiError(json.error ?? `HTTP_${res.status}`, json.message ?? '', res.status, json);
  }
  return json as T;
}

/** A fresh key so a double tap on "Buy" makes one order. */
export function newKey(): string {
  return crypto.getRandomValues(new Uint32Array(3)).reduce((s, n) => s + n.toString(36), '').padEnd(10, '0').slice(0, 24);
}

// ─────────────────────────────────────────────────────────────────────────────
// Shapes
// ─────────────────────────────────────────────────────────────────────────────

export type Lang = 'en' | 'ar';
export type Currency = 'USD' | 'USDT' | 'SYP';

export interface Hero {
  title: string | null;
  subtitle: string | null;
  features: { icon: string; title: string }[];
}

export interface Boot {
  lang: Lang;
  brand: { name: string; tagline: string; logo: string; accent: string; support: string | null; channel: string | null; landing: string | null };
  hero: Hero;
  market: { slug: string; name: string; currency: Currency; rate: number; bot: string | null };
  login_bot: string | null;
  regions: { slug: string; name: string; url: string | null }[];
  redirect: string | null;
  signup_pending: { first_name: string; username: string } | null;
  maintenance: boolean;
  user: { id: number; name: string; username: string | null; email: string | null; telegram: boolean; balance: number; balance_label: string } | null;
}

export interface Tile {
  kind: 'group' | 'pack';
  id: string;
  name: string;
  image: string | null;
  emoji: string | null;
  price_label: string | null;
  original_label: string | null;
  in_stock: boolean;
  sale_percent: number;
}

export interface Category {
  id: string;
  name: string;
  description: string;
  image: string | null;
  emoji: string | null;
  parent_id: string | null;
  count?: number;
}

export interface InputField {
  key: string;
  label: string;
  per_unit: boolean;
  options: string[] | null;
}

export interface Pack {
  id: string;
  group_id: string | null;
  category_id: string | null;
  name: string;
  description: string;
  image: string | null;
  emoji: string | null;
  price: number | null;
  price_label: string | null;
  original: number | null;
  original_label: string | null;
  sale_percent: number;
  flash_ends_at: string | null;
  sold_out: boolean;
  stock: number | null;
  warranty_days: number;
  /** delivered by the store's team, not right after payment */
  manual?: boolean;
  eta_minutes?: number | null;
  qty: { min: number; max: number; fixed: number | null };
  qty_discounts: { min_qty: number; percent: number }[];
  inputs: InputField[];
}

export interface Group {
  id: string;
  category_id: string | null;
  name: string;
  description: string;
  image: string | null;
  emoji: string | null;
  from_label: string | null;
  in_stock: boolean;
  packs: Pack[];
}

export type OrderStatus =
  | 'pending_payment' | 'paid' | 'processing' | 'awaiting_provider' | 'manual_pending'
  | 'delivered' | 'partially_delivered' | 'failed' | 'refunded' | 'partially_refunded' | 'cancelled';

export interface Order {
  code: string;
  status: OrderStatus;
  status_label: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  delivered_qty: number;
  total: number;
  total_label: string;
  discount_label: string | null;
  refunded_label: string | null;
  items: string[];
  warranty_until: string | null;
  created_at: string;
  delivered_at: string | null;
  missing: number;
  missing_label: string | null;
}

export interface Method {
  method: string;
  name: string;
  min: number;
  min_label: string;
  variants: { id: string; label: string }[];
  automatic: boolean;
}

export type DepositStatus = 'pending' | 'confirming' | 'paid' | 'expired' | 'rejected' | 'cancelled' | 'failed';

export interface Deposit {
  id: string;
  status: DepositStatus;
  status_label: string;
  method: string;
  method_name: string;
  amount_label: string;
  credited_label: string | null;
  pay_amount: number | null;
  pay_currency: string | null;
  reference: string | null;
  expires_at: string | null;
  created_at: string;
  proof_sent: boolean;
  order_code: string | null;
  html: string | null;
  copy: { label: string; value: string }[];
  pay_url: string | null;
  image_url: string | null;
  needs_proof: boolean;
  can_check: boolean;
}

export const ORDER_OPEN: OrderStatus[] = ['paid', 'processing', 'awaiting_provider', 'manual_pending'];
export const DEPOSIT_OPEN: DepositStatus[] = ['pending', 'confirming'];

export interface Shelf {
  category: Category & { count: number };
  items: Tile[];
}

export interface CatalogData {
  categories: (Category & { count: number })[];
  featured: Tile[];
  shelves: Shelf[];
  faq: { q: string; a: string }[];
  pay_methods: string[];
}
