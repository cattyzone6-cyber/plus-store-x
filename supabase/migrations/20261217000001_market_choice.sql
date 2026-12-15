-- Markets that share the main bot (docs/MARKETS.md): a new customer of the main bot picks their
-- region once. Existing customers count as having chosen (they keep their market).
alter table public.users add column if not exists market_chosen boolean not null default true;
