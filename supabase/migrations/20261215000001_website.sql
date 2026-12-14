-- Store website (docs/WEBSITE.md): customers sign in with Telegram on the market sites
-- (plustorex.store, sy.plustorex.store). Sessions live here; orders made there use channel 'web'.

create table if not exists public.web_sessions (
  token_hash   text primary key,                 -- sha256 of the cookie token (the token itself is never stored)
  user_id      bigint not null references public.users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_seen_at timestamptz not null default now(),
  user_agent   text
);
create index if not exists web_sessions_user_idx on public.web_sessions (user_id);
create index if not exists web_sessions_expires_idx on public.web_sessions (expires_at);

alter table public.web_sessions enable row level security;
revoke all on public.web_sessions from anon, authenticated;

alter table public.orders drop constraint if exists orders_channel_check;
alter table public.orders add constraint orders_channel_check check (channel in ('bot','api','web'));
