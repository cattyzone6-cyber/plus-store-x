import type { Env } from '../env';
import type { ButtonStyle, Lang } from '../types';
import type { DisplayCurrency, Rounding } from './money';
import { db, must } from './db';
import { decrypt, encrypt } from './crypto';

// ─────────────────────────────────────────────────────────────────────────────
// Settings are stored one row per top-level key in `settings`, merged over these
// defaults. Everything a store owner may want to change lives here so each client
// branch needs no code edits for branding / features / payments.
// ─────────────────────────────────────────────────────────────────────────────

export interface MenuButton {
  id: 'shop' | 'freebies' | 'deposit' | 'profile' | 'orders' | 'support' | 'referrals' | 'giveaways' | 'redeem' | 'language' | 'website' | 'channel' | 'faq';
  enabled: boolean;
  style: ButtonStyle;
  /** buttons sharing the same row number are placed side by side */
  row: number;
}

export interface ForceJoinChat {
  /** @username or numeric chat id (the bot must be an admin there) */
  chat_id: string;
  title: string;
  url: string;
}

export interface DiscountLevel {
  min_spent: number;
  percent: number;
  name_en?: string;
  name_ar?: string;
}

/** A payment method run from an API definition (see src/lib/spec.ts). */
export interface CustomGatewayConfig {
  /** slug, also the deposit method suffix: c_<id> */
  id: string;
  name_en: string;
  name_ar: string;
  enabled: boolean;
  fee_percent: number;
  min_amount: number;
  /** overrides spec.base_url when set */
  base_url: string;
  /** the PaymentSpec JSON */
  spec: unknown;
}

export interface AppSettings {
  brand: {
    name: string;
    tagline_en: string;
    tagline_ar: string;
    logo_url: string;
    bot_username: string; // without @
    channel_url: string;
    group_url: string;
    support_username: string; // without @
    website_url: string;
    order_prefix: string;
  };
  bot: {
    /** The BotFather owner of this bot has Telegram Premium → custom emoji allowed. */
    premium_emoji: boolean;
    default_lang: Lang;
    ask_lang_on_start: boolean;
    welcome_image_url: string;
    main_menu: MenuButton[];
    show_sold_out: boolean;
    category_columns: 1 | 2 | 3;
    qty_presets: number[];
    maintenance_mode: boolean;
    /** per-user update limit (admins exempt) */
    flood_limit: { enabled: boolean; max: number; window_sec: number };
    /** colors used for product buttons */
    in_stock_style: ButtonStyle;
    sold_out_style: ButtonStyle;
    nav_style: ButtonStyle;
    buy_style: ButtonStyle;
  };
  force_join: {
    enabled: boolean;
    chats: ForceJoinChat[];
  };
  features: {
    freebies: boolean;
    referrals: boolean;
    cashback: boolean;
    giveaways: boolean;
    discount_levels: boolean;
    redeem_codes: boolean;
    promo_codes: boolean;
    reseller_api: boolean;
    replacements: boolean;
    stock_channel_posts: boolean;
    download_txt: boolean;
  };
  pricing: {
    default_markup_percent: number;
    default_markup_fixed: number;
    rounding: Rounding;
    /** never route an order to a source whose cost is above what the customer paid */
    block_loss: boolean;
    discount_levels: DiscountLevel[];
    /** default when a product has on_failure = null */
    default_on_failure: 'next_source' | 'refund' | 'manual';
    /** what happens when every source failed */
    all_failed_action: 'refund' | 'manual';
    /** every markup price is at least cost × (1 + this %); manual prices below it pause the pack */
    min_margin_percent: number;
    /** lower prices automatically when a provider's cost drops (otherwise the old cost stays the basis) */
    follow_drops: boolean;
    /** a cost increase above this % pauses the pack until the owner accepts the new cost */
    max_jump_percent: number;
    /** resellers: markup % used instead of the provider / global markup (markup-priced packs) */
    reseller_markup_percent: number;
    /** resellers: % off manual-priced packs */
    reseller_discount_percent: number;
  };
  /** catalog organisation (product groups) */
  catalog: {
    /** word list for product names when grouping provider items: lowercase word → how to write it */
    name_words: Record<string, string>;
  };
  payments: {
    min_deposit: number;
    max_deposit: number;
    deposit_presets: number[];
    deposit_expire_minutes: number;
    /** one reminder halfway to expiry for a payment the customer opened but did not pay */
    payment_reminder: boolean;
    /** % each gateway keeps from you (for net profit), e.g. { nowpayments: 0.5 } */
    gateway_costs: Record<string, number>;
    /** first big top-ups are flagged and admins alerted */
    risk: { first_deposit_review_usd: number; new_account_hours: number };
    binance_pay: { enabled: boolean; fee_percent: number };
    binance_id: {
      enabled: boolean;
      pay_id: string;
      receiver_name: string;
      fee_percent: number;
      /** 'manual' = customer sends proof, an admin approves (no API key needed); 'auto' = matched with a read-only Binance API key */
      verify: 'manual' | 'auto';
      /** add random cents so transfers can be matched by amount */
      unique_amount: boolean;
      instructions_en: string;
      instructions_ar: string;
    };
    /** personal Bybit transfers to the store's UID (USDT / USDC, free, instant) */
    bybit_uid: {
      enabled: boolean;
      uid: string;
      receiver_name: string;
      fee_percent: number;
      /** 'manual' = proof + admin approval; 'auto' = matched with a read-only Bybit API key (secrets bybit_api_key / bybit_api_secret) */
      verify: 'manual' | 'auto';
      /** add random cents so transfers can be matched by amount */
      unique_amount: boolean;
      instructions_en: string;
      instructions_ar: string;
    };
    /** gateways run from API definitions (JSON) pasted by the owner; deposits use method c_<id> */
    custom: CustomGatewayConfig[];
    nowpayments: {
      enabled: boolean;
      pay_currency: string; // e.g. 'usdtbsc' (USDT BEP20)
      /** coins the customer can pick from (first = default); empty → pay_currency */
      coins: string[];
      min_amount: number;
      fee_percent: number;
      sandbox: boolean;
    };
    shamcash: {
      enabled: boolean;
      account_name: string;
      account_number: string;
      qr_image_url: string;
      /** what the customer transfers: dollars, pounds (converted), or their choice ('both'). The wallet is always USD. */
      currency: 'USD' | 'SYP' | 'both';
      /** the store's rate: new Syrian pounds per 1 USD (since the 2026 redenomination), e.g. 157. Also used to show SYP prices. */
      syp_per_usd: number;
      min_amount: number;
      fee_percent: number;
      instructions_en: string;
      instructions_ar: string;
      /** 'manual': an admin approves the proof. 'ghcash': sham.ghawi.app confirms the transfer (secret ghcash_api_key). */
      verify?: 'manual' | 'ghcash';
      /** GH-Cash wallet to invoice against; empty = the first active one */
      ghcash_wallet_id?: string;
      /** override for tests / a self-hosted GH-Cash; empty = https://sham.ghawi.app */
      ghcash_base_url?: string;
    };
  };
  referral: { percent: number };
  /** customer announcements (new products, back in stock, "notify me") */
  alerts: {
    new_products: boolean;
    restock: boolean;
    notify_me: boolean;
    /** wait this long after a product is created before announcing it (time to edit it) */
    new_delay_minutes: number;
    /** do not announce the same product as back in stock more often than this */
    restock_cooldown_hours: number;
    /** DM a customer when a saved favorite gets at least this % cheaper (0 = off) */
    favorite_drop_percent: number;
  };
  cashback: { points_per_usd: number; usd_per_point: number; min_redeem_points: number };
  warranty: {
    auto_replace_from_stock: boolean;
    default_resolution: 'replace' | 'refund';
    allow_refund_requests: boolean;
  };
  notifications: {
    /** Telegram chat id (group or user) that receives admin alerts */
    chat_id: string;
    /** channel for "new stock" posts */
    stock_channel_id: string;
    low_stock_threshold: number;
    events: {
      new_order: boolean;
      order_failed: boolean;
      manual_order: boolean;
      deposit_paid: boolean;
      deposit_review: boolean;
      ticket: boolean;
      low_provider_balance: boolean;
      low_stock: boolean;
      catalog_changes: boolean;
      new_user: boolean;
    };
    /** one Telegram message per day to the owner(s): sales, profit, top products, balances, missed searches */
    daily_summary: { enabled: boolean; hour_utc: number };
  };
  system: {
    /** 'paid' enables the Cloudflare Queue (binding JOBS must exist) and bigger batches */
    plan: 'free' | 'paid';
    public_base_url: string;
    sync_enabled: boolean;
    broadcast_batch_free: number;
    broadcast_batch_paid: number;
    /** admins with a verified authenticator must pass two-factor sign-in */
    require_2fa: boolean;
  };
  support: {
    hours_en: string;
    hours_ar: string;
    /** questions shown by the bot's FAQ button and /faq */
    faq: { q_en: string; a_en: string; q_ar: string; a_ar: string }[];
    /** customers can chat with support through the bot */
    live_chat: boolean;
  };
  /** the store website (docs/WEBSITE.md): each market's hosts serve its store; other hosts the landing page */
  website: {
    enabled: boolean;
    /** cookie domain shared by the market sites (e.g. plustorex.store); empty = worked out from the hosts */
    cookie_domain: string;
    /** where the Telegram-bot landing page lives (e.g. https://bot.plustorex.store), linked from the store */
    landing_url: string;
    /** the owner's own policy texts (privacy_en, terms_ar, refund_en, …); empty = built-in text (src/web/policies.ts) */
    pages: Partial<Record<`${'privacy' | 'terms' | 'refund'}_${'en' | 'ar'}`, string>>;
  };
  landing: {
    enabled: boolean;
    title_en: string;
    title_ar: string;
    subtitle_en: string;
    subtitle_ar: string;
    cta_en: string;
    cta_ar: string;
    hero_image_url: string;
    accent_color: string;
    show_products: boolean;
    features: { icon: string; title_en: string; title_ar: string; text_en: string; text_ar: string }[];
    faq: { q_en: string; q_ar: string; a_en: string; a_ar: string }[];
    footer_en: string;
    footer_ar: string;
    seo_description: string;
  };
  /** sales tools: ratings, first-order discount, best sellers */
  sales: {
    /** ask for ⭐1–5 after delivery */
    ratings_enabled: boolean;
    rating_delay_hours: number;
    /** approved 4–5 star reviews on the landing page */
    show_reviews: boolean;
    /** discount on a customer's first paid order (0 = off); the bigger of this and the level discount applies */
    first_order_percent: number;
    /** "Best sellers" at the top of the shop */
    best_sellers: boolean;
    best_sellers_days: number;
  };
  /** customer management */
  users: {
    /** quick tags offered in the admin bot and panel */
    tag_options: string[];
  };
  /** text overrides: key → { en, ar } (see src/lib/i18n) */
  texts: Record<string, { en?: string; ar?: string }>;
  /** regions with their own bot, prices and payment methods (docs/MARKETS.md) */
  markets: {
    /** off = one store as before (everyone in 'global') */
    enabled: boolean;
    list: MarketConfig[];
  };
}

export interface MarketConfig {
  /** 'global' is the default market (main bot); others e.g. 'sy' */
  slug: string;
  name_en: string;
  name_ar: string;
  /** @username of this market's bot, without @ (links that send customers to their own bot) */
  bot_username: string;
  /** website hostnames that open this market, e.g. ['sy.plustorex.store'] */
  hosts: string[];
  /** added on top of the normal (global) price */
  markup_percent: number;
  markup_fixed: number;
  /** deposit methods allowed here (e.g. 'shamcash', 'binance_id', 'c_<id>'); empty = every enabled method */
  payment_methods: string[];
  /** language for new customers of this market ('' = the bot default) */
  default_lang: Lang | '';
  /** off = new customers cannot join this market (existing ones keep it) */
  active: boolean;
  /** how prices and balances are shown here: 'USDT', 'SYP' (at payments.shamcash.syp_per_usd) or 'USD' */
  display_currency?: DisplayCurrency;
  /** no bot of its own: its customers shop in the main bot (new customers pick their region there) */
  main_bot?: boolean;
  /** sells only the products listed for it (market_prices[slug].listed), not the whole catalog */
  own_catalog?: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  brand: {
    name: 'My Store',
    tagline_en: 'Digital Subscription Store',
    tagline_ar: 'متجر الاشتراكات الرقمية',
    logo_url: '/assets/logo.jpg',
    bot_username: '',
    channel_url: '',
    group_url: '',
    support_username: '',
    website_url: '',
    order_prefix: 'PSX',
  },
  bot: {
    premium_emoji: false,
    default_lang: 'en',
    ask_lang_on_start: true,
    welcome_image_url: '',
    main_menu: [
      { id: 'shop', enabled: true, style: 'primary', row: 1 },
      { id: 'freebies', enabled: true, style: 'primary', row: 2 },
      { id: 'deposit', enabled: true, style: 'primary', row: 3 },
      { id: 'profile', enabled: true, style: 'primary', row: 3 },
      { id: 'orders', enabled: true, style: 'default', row: 4 },
      { id: 'giveaways', enabled: true, style: 'default', row: 4 },
      { id: 'support', enabled: true, style: 'success', row: 5 },
      { id: 'referrals', enabled: true, style: 'default', row: 6 },
      { id: 'language', enabled: true, style: 'default', row: 6 },
    ],
    show_sold_out: true,
    category_columns: 2,
    qty_presets: [1, 2, 3, 5, 10, 15, 20, 25],
    maintenance_mode: false,
    flood_limit: { enabled: true, max: 20, window_sec: 10 },
    in_stock_style: 'success',
    sold_out_style: 'danger',
    nav_style: 'default',
    buy_style: 'success',
  },
  force_join: { enabled: false, chats: [] },
  features: {
    freebies: true,
    referrals: true,
    cashback: true,
    giveaways: true,
    discount_levels: true,
    redeem_codes: true,
    promo_codes: true,
    reseller_api: false,
    replacements: true,
    stock_channel_posts: false,
    download_txt: true,
  },
  pricing: {
    default_markup_percent: 20,
    default_markup_fixed: 0,
    rounding: '0.01',
    block_loss: true,
    discount_levels: [],
    default_on_failure: 'next_source',
    all_failed_action: 'refund',
    min_margin_percent: 5,
    follow_drops: false,
    max_jump_percent: 30,
    reseller_markup_percent: 25,
    reseller_discount_percent: 10,
  },
  catalog: { name_words: {} },
  payments: {
    min_deposit: 1,
    max_deposit: 5000,
    deposit_presets: [5, 10, 25, 50, 100],
    deposit_expire_minutes: 60,
    payment_reminder: true,
    gateway_costs: { nowpayments: 0.5, binance_pay: 0, binance_id: 0, bybit_uid: 0, shamcash: 0 },
    risk: { first_deposit_review_usd: 50, new_account_hours: 24 },
    binance_pay: { enabled: false, fee_percent: 0 },
    binance_id: {
      enabled: false,
      pay_id: '',
      receiver_name: '',
      fee_percent: 0,
      verify: 'manual',
      unique_amount: true,
      instructions_en: '',
      instructions_ar: '',
    },
    bybit_uid: {
      enabled: false,
      uid: '',
      receiver_name: '',
      fee_percent: 0,
      verify: 'manual',
      unique_amount: true,
      instructions_en: '',
      instructions_ar: '',
    },
    custom: [],
    nowpayments: { enabled: false, pay_currency: 'usdtbsc', coins: ['usdtbsc'], min_amount: 5, fee_percent: 0, sandbox: false },
    shamcash: {
      enabled: false,
      account_name: '',
      account_number: '',
      qr_image_url: '',
      currency: 'USD',
      syp_per_usd: 0,
      min_amount: 1,
      fee_percent: 0,
      instructions_en: '',
      instructions_ar: '',
      verify: 'manual',
      ghcash_wallet_id: '',
      ghcash_base_url: '',
    },
  },
  referral: { percent: 5 },
  alerts: { new_products: true, restock: true, notify_me: true, new_delay_minutes: 10, restock_cooldown_hours: 12, favorite_drop_percent: 5 },
  cashback: { points_per_usd: 10, usd_per_point: 0.01, min_redeem_points: 100 },
  warranty: { auto_replace_from_stock: false, default_resolution: 'replace', allow_refund_requests: true },
  notifications: {
    chat_id: '',
    stock_channel_id: '',
    low_stock_threshold: 3,
    events: {
      new_order: true,
      order_failed: true,
      manual_order: true,
      deposit_paid: true,
      deposit_review: true,
      ticket: true,
      low_provider_balance: true,
      low_stock: true,
      catalog_changes: true,
      new_user: false,
    },
    daily_summary: { enabled: true, hour_utc: 21 },
  },
  system: {
    plan: 'free',
    public_base_url: '',
    sync_enabled: true,
    broadcast_batch_free: 25,
    broadcast_batch_paid: 400,
    require_2fa: false,
  },
  support: {
    hours_en: '',
    hours_ar: '',
    live_chat: true,
    faq: [
      { q_en: 'How fast is delivery?', a_en: 'Items in stock arrive in this chat automatically, usually within seconds of paying. Packs prepared by hand show their usual time on the pack, and you get a message as soon as they are ready.', q_ar: 'متى يصلني الطلب؟', a_ar: 'المنتجات المتوفرة تصلك تلقائياً في هذه المحادثة، غالباً خلال ثوانٍ من الدفع. الباقات التي تُجهَّز يدوياً يظهر وقتها المعتاد على الباقة، وتصلك رسالة فور جاهزيتها.' },
      { q_en: 'What does the warranty cover?', a_en: 'If your item stops working during the warranty period shown on the order, open it in My orders and request a replacement.', q_ar: 'ماذا يشمل الضمان؟', a_ar: 'إذا توقف المنتج عن العمل خلال مدة الضمان المذكورة على الطلب، افتحه من «طلباتي» واطلب الاستبدال.' },
      { q_en: 'How can I pay?', a_en: 'Top up your wallet in US dollars with one of the methods shown under Deposit, then pay for any order from your balance.', q_ar: 'كيف أدفع؟', a_ar: 'اشحن محفظتك بالدولار بإحدى الطرق الظاهرة في «الشحن»، ثم ادفع أي طلب من رصيدك.' },
      { q_en: 'Can I get a refund?', a_en: 'If an order cannot be delivered, the amount goes back to your wallet automatically. For other cases, contact support with your order code.', q_ar: 'هل يمكنني استرداد المبلغ؟', a_ar: 'إذا تعذّر تسليم الطلب يعود المبلغ إلى محفظتك تلقائياً. في الحالات الأخرى تواصل مع الدعم مع رقم الطلب.' },
      { q_en: 'How do I use what I received?', a_en: 'Follow the note in the delivery message. Use the copy buttons under it to copy the email, password or code exactly.', q_ar: 'كيف أستخدم ما استلمته؟', a_ar: 'اتبع الملاحظة في رسالة التسليم، واستخدم أزرار النسخ تحتها لنسخ البريد أو كلمة المرور أو الكود بدقة.' },
      { q_en: 'How do I contact support?', a_en: 'Open Support and tap “Chat with support” — an admin answers you right here in the bot.', q_ar: 'كيف أتواصل مع الدعم؟', a_ar: 'افتح «الدعم» واضغط «محادثة الدعم» — يرد عليك أحد المشرفين هنا داخل البوت.' },
    ],
  },
  website: { enabled: false, cookie_domain: '', landing_url: '', pages: {} },
  landing: {
    enabled: true,
    title_en: 'Every subscription you use, one chat away.',
    title_ar: 'كل اشتراكاتك… على بُعد رسالة.',
    subtitle_en: 'ChatGPT, Netflix, CapCut, Canva and more. Pay from your wallet and get your account or code in Telegram, with a warranty on every order.',
    subtitle_ar: 'ChatGPT وNetflix وCapCut وCanva وغيرها. ادفع من محفظتك واستلم حسابك أو كودك داخل تيليجرام، مع ضمان على كل طلب.',
    cta_en: 'Open in Telegram',
    cta_ar: 'افتح في تيليجرام',
    hero_image_url: '',
    accent_color: '#F5B301',
    show_products: true,
    features: [
      { icon: '⚡', title_en: 'Delivered by the bot', title_ar: 'يسلّمك البوت مباشرة', text_en: 'In-stock items arrive in your chat automatically, usually within seconds of paying.', text_ar: 'المنتجات المتوفرة تصلك تلقائياً في المحادثة، غالباً خلال ثوانٍ من الدفع.' },
      { icon: '🛡️', title_en: 'A warranty you can actually claim', title_ar: 'ضمان تستطيع استخدامه فعلاً', text_en: 'If something stops working, request a replacement from the order itself.', text_ar: 'إذا توقف شيء عن العمل، اطلب الاستبدال من الطلب نفسه.' },
      { icon: '💵', title_en: 'One wallet, in US dollars', title_ar: 'محفظة واحدة بالدولار', text_en: 'Top up with Binance, USDT or ShamCash, then buy whenever you like.', text_ar: 'اشحن عبر بينانس أو USDT أو شام كاش، واشترِ متى شئت.' },
      { icon: '💬', title_en: 'People behind the bot', title_ar: 'أشخاص حقيقيون خلف البوت', text_en: 'Support in Arabic and English for anything the bot cannot solve.', text_ar: 'دعم بالعربية والإنجليزية لأي شيء لا يحلّه البوت.' },
    ],
    faq: [
      { q_en: 'How do I buy?', q_ar: 'كيف أشتري؟', a_en: 'Open the bot, top up your wallet, pick a category and a pack. The order is sent to your chat.', a_ar: 'افتح البوت، اشحن محفظتك، اختر القسم ثم الباقة. يصلك الطلب في المحادثة.' },
      { q_en: 'How fast is delivery?', q_ar: 'متى يصلني الطلب؟', a_en: 'Items in stock are delivered automatically within seconds. Products prepared by hand are marked in the bot and sent as soon as they are ready.', a_ar: 'المنتجات المتوفرة تُسلَّم تلقائياً خلال ثوانٍ. المنتجات التي تُجهَّز يدوياً موضّحة في البوت وتُرسل فور جاهزيتها.' },
      { q_en: 'What if it stops working?', q_ar: 'ماذا لو توقف عن العمل؟', a_en: 'Open the order in the bot and request a replacement during the warranty period shown on it.', a_ar: 'افتح الطلب في البوت واطلب الاستبدال خلال فترة الضمان المذكورة عليه.' },
      { q_en: 'How can I pay?', q_ar: 'كيف أدفع؟', a_en: 'You top up a wallet in US dollars with the methods shown in the bot, then pay for orders from that balance.', a_ar: 'تشحن محفظة بالدولار بالطرق الظاهرة في البوت، ثم تدفع طلباتك من هذا الرصيد.' },
    ],
    footer_en: '',
    footer_ar: '',
    seo_description: 'Digital subscriptions sold and delivered inside Telegram: ChatGPT, Netflix, CapCut, Canva and more, with a warranty on every order.',
  },
  sales: {
    ratings_enabled: true,
    rating_delay_hours: 24,
    show_reviews: true,
    first_order_percent: 0,
    best_sellers: true,
    best_sellers_days: 30,
  },
  users: {
    tag_options: ['VIP', 'reseller', 'suspicious', 'wholesale'],
  },
  texts: {},
  markets: {
    enabled: false,
    list: [
      { slug: 'global', name_en: 'Global', name_ar: 'عالمي', bot_username: '', hosts: [], markup_percent: 0, markup_fixed: 0, payment_methods: [], default_lang: '', active: true },
    ],
  },
};

export type SettingsKey = keyof AppSettings;
export const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingsKey[];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep merge: objects merge recursively, arrays and scalars from `over` replace `base`. */
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(over)) return (over === undefined ? base : (over as T));
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    const b = (base as Record<string, unknown>)[k];
    out[k] = isPlainObject(b) && isPlainObject(v) ? deepMerge(b, v) : v;
  }
  return out as T;
}

// Per-isolate cache. Admin writes call invalidateSettings(); other isolates refresh within TTL.
let cached: { at: number; value: AppSettings } | null = null;

/** Settings already loaded in this isolate (no I/O), or null. */
export function peekSettings(): AppSettings | null {
  return cached && Date.now() - cached.at < TTL_MS ? cached.value : null;
}
const TTL_MS = 300_000;

export async function getSettings(env: Env, fresh = false): Promise<AppSettings> {
  if (!fresh && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const rows = must(await db(env).from('settings').select('key,value'), 'settings') as { key: string; value: unknown }[];
  let value: AppSettings = structuredClone(DEFAULT_SETTINGS);
  for (const r of rows) {
    if (r.key in value) {
      (value as unknown as Record<string, unknown>)[r.key] = deepMerge((value as unknown as Record<string, unknown>)[r.key], r.value);
    }
  }
  cached = { at: Date.now(), value };
  return value;
}

export function invalidateSettings(): void {
  cached = null;
}

/** Replace one top-level settings section (merged over defaults when read). */
export async function saveSettingsSection<K extends SettingsKey>(env: Env, key: K, value: Partial<AppSettings[K]>): Promise<void> {
  must(await db(env).from('settings').upsert({ key, value, updated_at: new Date().toISOString() }), 'settings upsert');
  invalidateSettings();
}

// ─────────────────────────────────────────────────────────────────────────────
// Encrypted secrets (payment gateway keys etc.)
// ─────────────────────────────────────────────────────────────────────────────

export const SECRET_KEYS = [
  'binance_pay_api_key',
  'binance_pay_secret_key',
  'binance_api_key',
  'binance_api_secret',
  'nowpayments_api_key',
  'nowpayments_ipn_secret',
  'ghcash_api_key',
  'bybit_api_key',
  'bybit_api_secret',
] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];
/** per custom gateway (id = CustomGatewayConfig.id) */
export type CustomSecretKey = `custom:${string}:token` | `custom:${string}:webhook_secret` | `market:${string}:bot_token`;

export function customSecretKey(id: string, which: 'token' | 'webhook_secret'): CustomSecretKey {
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(id)) throw new Error('Invalid gateway id');
  return `custom:${id}:${which}`;
}

const secretCache = new Map<string, { at: number; value: string | null }>();

export async function getSecret(env: Env, key: SecretKey | CustomSecretKey): Promise<string | null> {
  const c = secretCache.get(key);
  if (c && Date.now() - c.at < TTL_MS) return c.value;
  const row = must(await db(env).from('secrets').select('value_enc').eq('key', key).maybeSingle(), 'secret') as { value_enc: string } | null;
  const value = row ? await decrypt(row.value_enc, env.ENCRYPTION_KEY) : null;
  secretCache.set(key, { at: Date.now(), value });
  return value;
}

export async function setSecret(env: Env, key: SecretKey | CustomSecretKey, value: string | null): Promise<void> {
  if (!value) {
    must(await db(env).from('secrets').delete().eq('key', key), 'secret delete');
  } else {
    const value_enc = await encrypt(value, env.ENCRYPTION_KEY);
    must(await db(env).from('secrets').upsert({ key, value_enc, updated_at: new Date().toISOString() }), 'secret upsert');
  }
  secretCache.delete(key);
}

/** Base URL of this deployment (for webhooks / links). */
export function baseUrl(s: AppSettings, req?: Request): string {
  if (s.system.public_base_url) return s.system.public_base_url.replace(/\/+$/, '');
  if (req) return new URL(req.url).origin;
  return '';
}
