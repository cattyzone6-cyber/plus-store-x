# Store website

The store also sells on the web, with the same catalog, wallet and orders as the Telegram bot.

| Host | Serves |
|---|---|
| `plustorex.store` | Global store (the market whose hosts list it) |
| `sy.plustorex.store` | Syria store |
| `bot.plustorex.store`, the workers.dev address, any other host | The bot landing page |

`/admin`, `/api/*` and the webhooks work on every host.

## How it is built

- `store/`: a React + Vite + Tailwind app, built to `public/store` (`npm run build`). Its look is its own; the brand colour is Settings → Landing → Accent colour.
- `src/web/serve.ts`: on a store host, every page path returns `public/store/index.html` (title, language and description filled in). Files under `/store/assets` come straight from the assets binding.
- `src/web/api.ts`: the JSON API the app calls, at `/api/store/*`. It answers only on a store host.
- `src/web/session.ts`: sign-in.
- `src/web/hosts.ts`: which host belongs to which market.

## Markets and prices

- A visitor sees prices for the site's market, e.g. Syrian pounds on `sy.`.
- A signed-in customer always shops in their own market (`users.market`). On another market's site they are sent to their own.
- A customer who signs up on the web picks their region once. Syria goes to `sy.`; it is the same choice the bot asks.

## Sign-in

- The Telegram Login Widget is checked on the server against the bot of the site's market:
  - the global bot on `plustorex.store`;
  - the Syria bot on `sy.plustorex.store`.
- The widget asks for permission to message the customer, so order updates also arrive in Telegram.
- Sessions:
  - Stored in `web_sessions`, as a sha256 of a random token.
  - The cookie is HttpOnly, Secure and SameSite=Lax, and lasts 30 days.
  - One cookie domain covers all store hosts, so a sign-in on `plustorex.store` still works after the redirect to `sy.`.
  - Expired sessions are purged hourly by the cron job.
- Write requests must be JSON and come from a store host (Origin check).

## Orders and top-ups

- Orders are made like the reseller API's: `createOrder` with `channel: 'web'`, then paid from the wallet.
- If the wallet is short, the order waits as `pending_payment`. A top-up linked to it pays it automatically.
- Top-ups use the market's payment methods (`createDeposit`). The instructions are shown on the page:
  - copy buttons;
  - pay link or QR code;
  - "I've paid" check;
  - a transaction-number proof for manual methods.
- Delivered items show on the order page and are also sent to the customer in Telegram (when the bot can reach them).
- Maintenance mode pauses web orders and top-ups.

## Turning it on

1. Run the migration `supabase/migrations/20261215000001_website.sql`.
2. Admin → Markets:
   - Global hosts: `plustorex.store`
   - Syria hosts: `sy.plustorex.store`
   - Each market needs its bot username set.
3. @BotFather → `/setdomain`:
   - global bot → `plustorex.store`
   - Syria bot → `sy.plustorex.store`
4. Cloudflare → the worker → Settings → Domains & Routes: add `plustorex.store`, `sy.plustorex.store` and `bot.plustorex.store` as custom domains.
5. Admin → Settings → Website:
   - turn it on;
   - optionally set the landing address `https://bot.plustorex.store`.
6. `npm run build`, then deploy.

Local development: run `npm run dev` (the worker) and `npm run dev:store`. The store dev server proxies `/api` to the worker. A store host is needed for the API to answer, so add `localhost` to a market's hosts on a dev database only.

## A store's own theme

One store can look different without touching the shared code. On that store's own branch, put files in
`store/src/theme/override/`, with the same paths as under `store/src/` (for example
`theme/override/pages/Home.tsx` replaces `pages/Home.tsx`). The build (`storeTheme()` in `store/vite.config.ts`)
uses an override wherever the standard file is imported; inside an override, `@base/...` still reaches the
standard file, so a theme can reuse parts such as `BuyPanel` from `@base/pages/Product`.

- `main` has no override folder, so merging `main` into a store's branch never conflicts with its theme.
- A theme changes the look only. Products, names, pictures, prices and store text still come from the
  database (admin), and checkout, wallet and sign-in stay the standard ones.
