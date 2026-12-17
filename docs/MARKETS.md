# Markets: one store, several regions

Some stores sell to two audiences at once, for example **Global** customers who pay in crypto and get
the cheaper price, and **Syria** customers who pay with ShamCash and get a higher price (more hand-holding,
local payment costs). Boti handles this with **markets**. A store without markets turned on behaves exactly
as before: everything belongs to the default market `global`.

Turn it on in the admin panel → Settings → Markets.

## The rules

1. **A market** has its own name, Telegram bot, web addresses, price rule and payment methods.
   The default market is always `global`; it uses the store's main bot (`TELEGRAM_BOT_TOKEN`).
2. **A market has its own bot, or shares the main bot.** Its own bot is a second bot made with @BotFather; its
   token is saved (encrypted) in Settings → Markets and its webhook is `/webhook/telegram/<market>`.
   With **Use the main bot** on, it has no bot or webhook of its own: its customers shop in the main bot, at
   their market's prices, currency and payment methods.
3. **A customer belongs to exactly one market**, chosen when they sign up:
   - in Telegram, by the bot they start first (Syria bot → `sy`). When markets share the main bot, a new
     customer of the main bot picks their region once (after the language), unless they came from a store
     site's "sign in with Telegram" code, which gives them that site's region;
   - on the website (phase 3), by the region they pick at sign-up, defaulting to the market of the site they are on.
4. **The market is sticky.** A Syria customer who opens the Global bot (or the Global site) is sent to the
   Syria bot (or site). Only an admin can move a customer to another market (Admin → Users → the customer → Region).
   Admins are never blocked: they can use every bot, and see the prices of their own market.
   **Every market:** an admin can let one customer shop in every market (Region → *Can shop in every market*).
   That customer uses any bot or site at **that** market's prices and payment methods. Their region stays
   their home: messages outside a chat still come from its bot.
5. **The wallet belongs to the customer's market.** Money paid in through Syria methods can only be spent at
   Syria prices, so nobody can top up with ShamCash and buy at Global prices. Because of that, moving a customer
   with a balance to another market needs the admin to confirm it explicitly. An every-market customer has one
   wallet for all markets, so the admin confirms that too when they have a balance.
6. **Prices.** Every product keeps its normal price (cost + markup, or a manual price). This is the **Global**
   price. Each other market adds its own markup on top (a % and/or a fixed amount, then the store's rounding).
   A product can also have a set price in a market, or be hidden there. Resellers keep their own price.
   **Own catalog:** a market can sell only the products added to it (Markets → *Only products added to this
   market*). Then a product shows there only when it is marked *Sold here* (product editor, or select products in
   Packs → Markets → *Sell there*); new products stay out until added. Plus Store X: Syria sells only its own
   hand-delivered products, Global sells the provider products.
7. **Payment methods.** Each market lists the methods its customers may use (empty = every enabled method).
   The list is enforced by the server, not only hidden in the bot. Example: ShamCash only in Syria.
8. **Records.** Every order and top-up stores its market, so sales, profit and deposits can be split by market.
9. **Messages** to a customer outside a chat (deliveries, top-up confirmations, broadcasts) are sent by the bot
   of the customer's market, the only bot they have started.
10. **Websites** (phase 3). Each market lists its web addresses. The address decides the market: for Plus Store X,
    `plustorex.store` is Global (also the landing page) and `sy.plustorex.store` is Syria. A signed-in customer is
    always sent to the site of their own market.

## Example: Plus Store X

| | Global (`global`) | Syria (`sy`) |
|---|---|---|
| Bot | the current bot | the same bot (**Use the main bot**), or a new bot from @BotFather |
| Website | `plustorex.store` | `sy.plustorex.store` |
| Price | normal price | normal price + Syria markup, per-product overrides |
| Prices shown in | USD | USD (SYP can be chosen) |
| Payment | Binance, Bybit, USDT / USDC | ShamCash in SYP or USD (through the `sham.ghawi.app` gateway), Binance, Bybit, USDT / USDC |
| ShamCash rate | – | 157 SYP per 1 USD (Payments → ShamCash) |

`ghawi.app` and `sham.ghawi.app` belong to the coder (the ShamCash gateway service), not to the store.

## Money and payments

- **The wallet is always USD.** Balances, prices and orders are stored in dollars; each market only *shows*
  them its own way: **Prices shown in** on the market (USDT, SYP or USD). SYP uses the one store rate,
  Payments → ShamCash → *SYP per 1 USD* (new pounds, e.g. 157), rounded **up** to whole pounds.
  A Syria customer who types a top-up amount types pounds; it is converted back to dollars.
- **ShamCash** (*Customer pays in*): USD, SYP, or *Customer chooses* (the bot asks "SYP or USD" before the
  amount). Either way the wallet gets the dollars asked for.
- **ShamCash confirmation**: *Manual* (an admin approves the screenshot / transaction number) or
  *Automatic (GH-Cash)*: the coder's `sham.ghawi.app` invoices the exact amount and confirms the transfer
  by itself; a customer can paste the transaction number. Short, larger or older transfers always wait for
  an admin. Needs the secret `ghcash_api_key` (Payments → API keys) and a linked ShamCash wallet there.
  If GH-Cash is down and an account number is filled in, the customer still gets manual instructions.
- **Bybit UID**: the customer sends USDT or USDC to the store's Bybit UID (free, instant). *Automatic*
  needs a read-only Bybit API key (`bybit_api_key` / `bybit_api_secret`); random cents make each amount
  unique. *Manual* = proof + admin.
- **USDC**: Binance Pay ID and Bybit accept USDC 1:1 with USDT; NOWPayments can offer USDC networks
  (BEP20, Solana, Polygon, ERC20): tick them in Payments.

## Setting up a new market (checklist)

1. Own bot only: create the bot with @BotFather and copy its token.
2. Admin → Settings → Markets: turn markets on, add the market (slug e.g. `sy`), set the markup,
   **Prices shown in** and the allowed payment methods. Either keep **Use the main bot** on (nothing else to
   set up), or turn it off, paste the bot token and press **Set webhook** for it.
3. Optional: per-product prices or hiding in the product editor (Markets box). For a market with its own
   catalog: Packs → filter *Not in <market>* → select → Markets → *Sell there*.
4. Move existing customers who belong there: Admin → Users → the customer → Region.

## For the coder

- Settings section `markets` (`src/lib/settings.ts`), helpers in `src/lib/markets.ts`.
- Columns: `users.market`, `orders.market`, `deposits.market`, `products.market_prices`
  (migration `20261214000001_markets.sql`); `users.market_chosen` (false until a new main-bot customer
  picked a region, migration `20261217000001_market_choice.sql`).
- Shared main bot: `MarketConfig.main_bot`; `usesMainBot`, `regionChoices`, `marketOfUpdate` (the market an
  update is served in) in `src/lib/markets.ts`; the picker is `showRegionPicker` (button `mkt:<slug>`).
- Pricing: `priceProduct(..., { market })` in `src/services/pricing.ts` (`applyMarketPrice`).
- Own catalog: `MarketConfig.own_catalog` + `products.market_prices[slug].listed`, read by `hiddenInMarket`.
- Every market: `users.all_markets` (migration `20261218000001_all_markets.sql`). The bot and the web API swap in
  the market the customer shops in with `asShopper` / `shoppingMarket` (`src/lib/markets.ts`), so the rest of the
  code keeps reading `user.market`. Never save that swapped-in user's `market` back to the database.
- Bot: `/webhook/telegram/:market` in `src/index.ts`; `handleTelegramWebhook` builds a market env whose
  `TELEGRAM_BOT_TOKEN` is that market's bot, so everything inside an update replies through the right bot.
- Out-of-chat sends: `tg()` (`src/lib/telegram.ts`) picks the bot of the customer's market by `chat_id`.
- Money shown to customers: `money(ctx, usd)` in the bot (`src/bot/context.ts`), `moneyForUser(s, user)`
  elsewhere (`src/lib/markets.ts`); admin texts stay in USD (`fmtUsd`).
- Gateway choices before the amount (NOWPayments network, ShamCash currency): `PaymentGateway.variants`,
  button `dep:v:<method>:<id>` / `pay:<order>:<method>:<id>`, passed to `create()` as `coin`.
- GH-Cash client: `src/payments/ghcash.ts` (pure `invoiceVerdict`); Bybit: `src/payments/bybitUid.ts`
  (migration `20261214000002_bybit_uid.sql` allows the `bybit_uid` method).
- Telegram file ids belong to one bot: a ShamCash proof sent to the Syria bot is read with the Syria token
  (`deposits.market`).

## "My store" page (admin → /easy)

One simple page per market for the everyday edits: sections, products, packs, prices, on/off, and a
customer view (the market's site in a frame). It uses `/api/admin/quick*` (owner only).

- A price typed there is the market's set price (`market_prices[slug].price`); in Global it is the
  pack's own fixed price (`pricing_mode: manual`).
- "Remove from this store" un-lists (own catalog) or hides the pack in that market only.
- A new product or a pack added from the list that was off everywhere is sold only in that market:
  it is hidden in the other markets that sell everything by default.
- The admin menu starts short (the everyday pages only); "Advanced mode" at the bottom of the menu shows every page (remembered per browser).
- A market's own site never asks a new customer for a region and links to that market's bot.

## Edit the store on its site (live editing)

The owner can edit a store right on its own website: admin → My store → **Open in edit mode**.

- The admin API (`POST /api/admin/quick/edit-link`) signs a link token for that market's site
  (2 minutes, HMAC with `ENCRYPTION_KEY`, in the address's `#fragment`, so it never reaches a
  server log). The site trades it at `POST /api/store-edit/start` for an edit cookie: httpOnly,
  `SameSite=Strict`, path `/api/store-edit`, 12 hours, for that site's market only
  (`src/web/edit.ts`, `src/web/editToken.ts`).
- Every request re-checks that the admin is still an **owner** (cached 60 s). Writes must come from
  the same site (Origin) as JSON, or as a picture upload.
- With the cookie the site calls the same endpoints as the My store page (`/api/store-edit/quick*`
  = `quick.ts`), so both stay one set of rules.
- On the site (`store/src/lib/edit.tsx`, `store/src/edit/EditLayer.tsx`): a pencil, a **+** and a bin
  on the hero words, sections, products, packages, prices and questions; every delete asks first.
  "See as customer" hides the tools; ✕ ends the session. Customers never download the editor
  (its own chunk, loaded only in an edit session).
- **Delete means "out of this store"**: a product or a section's products stop selling in this
  market (`/quick/products/:id/remove`, `/quick/categories/:id/remove`); they stay in the catalog and
  in other stores, and come back from "Add product". Questions are really deleted.
- The hero words and questions are the store's (Settings → Landing page and Branding), so they are
  the same on every site; a line typed in Arabic leaves a different English line alone.
- A theme (client branch) shows the tools through `TileEditTools` / `TileEditBar` /
  `AddProductCard` / `ProductEditButtons` and `useEditor()`.

### Adding from a supplier

"From suppliers" (My store and the site's editor) searches the suppliers' own catalogs
(`GET /quick/supplier`, every word must match, what is in stock first), not only what was imported
before. "Add" (`POST /quick/supplier/add`) imports the item if needed (a pack with that supplier as
its source) and puts it on sale in that store only. A store other than the main one needs a set
price; it never goes below cost + the minimum margin (the grey number). A pack whose supplier no
longer sells it shows "The supplier no longer sells this" instead of "By hand".

### Pictures: use one again

Every picture field (the admin's image fields, My store, the site's editor) can pick from the
pictures the store already has: uploads in the public bucket (newest first), and the pictures of
products, sections and supplier items, searchable by product name (`GET /api/admin/images`,
`/quick/images`). Picking one reuses its address; nothing is copied.
