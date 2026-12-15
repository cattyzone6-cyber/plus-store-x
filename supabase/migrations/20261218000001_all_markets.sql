-- A customer who may shop in every market (docs/MARKETS.md): each bot and site at its own prices,
-- with their one USD wallet. Set by an owner in Admin → Users.
alter table public.users add column if not exists all_markets boolean not null default false;
