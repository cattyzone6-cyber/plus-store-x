# Markets: one store, several regions

Some stores sell to two audiences at once, for example **Global** customers who pay in crypto and get
the cheaper price, and **Syria** customers who pay with ShamCash and get a higher price (more hand-holding,
local payment costs). Boti handles this with **markets**. A store without markets turned on behaves exactly
as before: everything belongs to the default market `global`.

Turn it on in the admin panel → Settings → Markets.

## The rules

1. **A market** has its own name, Telegram bot, web addresses, price rule and payment methods.
   The default market is always `global`; it uses the store's main bot (`TELEGRAM_BOT_TOKEN`).
2. **Each market has its own bot.** The Syria bot is a second bot made with @BotFather. Its token is saved
   (encrypted) in Settings → Markets and its webhook is `/webhook/telegram/<market>`.
3. **A customer belongs to exactly one market**, chosen when they sign up:
   - in Telegram, by the bot they start first (Syria bot → `sy`);
   - on the website (phase 3), by the region they pick at sign-up, defaulting to the market of the site they are on.
4. **The market is sticky.** A Syria customer who opens the Global bot (or the Global site) is sent to the
   Syria bot (or site). Only an admin can move a customer to another market (Admin → Users).
   Admins are never blocked: they can use every bot, and see the prices of their own market.
5. **The wallet belongs to the customer's market.** Money paid in through Syria methods can only be spent at
   Syria prices, so nobody can top up with ShamCash and buy at Global prices. Because of that, moving a customer
   with a balance to another market needs the admin to confirm it explicitly.
6. **Prices.** Every product keeps its normal price (cost + markup, or a manual price). This is the **Global**
   price. Each other market adds its own markup on top (a % and/or a fixed amount, then the store's rounding).
   A product can also have a set price in a market, or be hidden there. Resellers keep their own price.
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
| Bot | the current bot | a new bot from @BotFather |
| Website | `plustorex.store` | `sy.plustorex.store` |
| Price | normal price | normal price + Syria markup, per-product overrides |
| Payment | Binance, Bybit, USDT / USDC | ShamCash (through the `sham.ghawi.app` gateway), Binance, Bybit, USDT / USDC |
| ShamCash rate | – | 157 SYP per 1 USD (Payments → ShamCash) |

`ghawi.app` and `sham.ghawi.app` belong to the coder (the ShamCash gateway service), not to the store.

## Setting up a new market (checklist)

1. Create the bot with @BotFather and copy its token.
2. Admin → Settings → Markets: turn markets on, add the market (slug e.g. `sy`), paste the bot token,
   set the markup and the allowed payment methods, then press **Set webhook** for it.
3. Optional: per-product prices or hiding in the product editor (Markets box).
4. Move existing customers who belong there: Admin → Users → the customer → Market.

## For the coder

- Settings section `markets` (`src/lib/settings.ts`), helpers in `src/lib/markets.ts`.
- Columns: `users.market`, `orders.market`, `deposits.market`, `products.market_prices`
  (migration `20261214000001_markets.sql`).
- Pricing: `priceProduct(..., { market })` in `src/services/pricing.ts` (`applyMarketPrice`).
- Bot: `/webhook/telegram/:market` in `src/index.ts`; `handleTelegramWebhook` builds a market env whose
  `TELEGRAM_BOT_TOKEN` is that market's bot, so everything inside an update replies through the right bot.
- Out-of-chat sends: `tg()` (`src/lib/telegram.ts`) picks the bot of the customer's market by `chat_id`.
- Telegram file ids belong to one bot: a ShamCash proof sent to the Syria bot is read with the Syria token
  (`deposits.market`).
