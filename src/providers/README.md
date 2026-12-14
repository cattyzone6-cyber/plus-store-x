# Provider adapters

Each supplier API is one file implementing `ProviderAdapter` (`types.ts`):

| method | used by | notes |
|---|---|---|
| `getBalance` | admin "test connection", cron balance check | return USD in `balance_usd` |
| `listProducts` | catalog sync (cron / "sync now") | normalize everything to USD; `stock: null` = unlimited |
| `purchase` | order fulfilment | must be idempotent on `idempotency_key` |
| `getOrder` | polling orders left `pending` | |

Purchase results:
- `completed` + `items` (one string per unit) → delivered to the customer.
- `pending` + `provider_order_ref` → order waits in `awaiting_provider`, polled by cron.
- `failed` + `retryable: true` → nothing was charged; the order may fail over to the next source.
- `failed` + `retryable: false`, or a thrown error (timeout / 5xx) → outcome unknown; the order stops and an admin is alerted.
- Throw `ProviderError` with status 429 and `retryAfterSec` on rate limits; the provider is paused until then.

## Adding a provider
1. Create `src/providers/<kind>.ts` exporting `const <kind>: ProviderAdapter` (use `providerFetch` from `http.ts`).
2. Register it in `src/providers/registry.ts` (`ADAPTERS`).
3. In the admin panel: Providers → Add, choose the new type, paste the key, Test, Sync.

Existing adapters:
- `ventebot` — VenteBot Reseller API (Storebat).
- `canboso` — Canboso Buyer API, shared by several stores (NovasGlobal, HitMeow…). Add one provider row per buyer key.
- `dantehub` — DanteHub Partner API (DanteHubBot). Prices in USDT (treated 1:1 as USD). Orders are mostly fulfilled by hand at DanteHub, so they arrive later through polling. One delivery text per order, so products are limited to 1 unit per order unless `config.allow_multi_qty` is set. Products that need customer details are flagged as activation and are never ordered (the API cannot carry those details). Paid test products are hidden unless `config.include_test_products`.
  Order history never returns credentials, so only the purchase response can deliver accounts; orders completing later are slot/upgrade products that need none. If prices come in a non-USD currency, set `usd_rate` (local currency per 1 USD) in the provider config.
- `aihub` — AIHub Store API (https://api.aihub.fashion/docs). Key `sapi_…` in `X-API-Key`; prices and balance in USD; top-ups only inside the AIHub Telegram bot. Products with `input_required` ask the customer for one `customer_input` field (one value per unit, except `tguser`/`muse`). AIHub's per-order delivery note is appended to the last delivered item. Orders waiting for a login code, or delivered as files (which only reach AIHub's bot), end up with an admin. `refunded` orders fail over to the next source; `cancelled` ones stop for an admin.
