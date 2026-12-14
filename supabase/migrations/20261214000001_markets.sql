-- Markets (docs/MARKETS.md): one store sold in several regions, each with its own bot,
-- prices and payment methods. Every customer belongs to exactly one market; 'global' is the
-- default market, so stores that never turn markets on are unchanged.

alter table public.users add column if not exists market text not null default 'global'
  check (market ~ '^[a-z0-9][a-z0-9-]{0,19}$');
alter table public.orders add column if not exists market text;
alter table public.deposits add column if not exists market text;
-- { "<market>": { "price": 5.5 } | { "hidden": true } }
alter table public.products add column if not exists market_prices jsonb not null default '{}'::jsonb
  check (jsonb_typeof(market_prices) = 'object');

create index if not exists users_market_idx on public.users (market) where market <> 'global';
create index if not exists orders_market_idx on public.orders (market, created_at desc) where market is not null;
