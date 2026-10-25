-- Customer experience: subscription dates, delivery ETAs, live support chat.

-- pack length in days (null = no length shown, 0 = lifetime); orders get their end date at delivery
alter table public.products add column if not exists duration_days integer check (duration_days is null or duration_days >= 0);
alter table public.products add column if not exists manual_eta_minutes integer check (manual_eta_minutes is null or manual_eta_minutes > 0);
alter table public.orders add column if not exists ends_at timestamptz;
-- typical time a provider needs for orders it prepares by hand
alter table public.providers add column if not exists delivery_minutes integer check (delivery_minutes is null or delivery_minutes > 0);

-- backfill duration_days from the duration text ("1 year", "3 months", "9 days", "Lifetime")
update public.products set duration_days = case
    when duration_en ~* '^\s*lifetime\s*$' then 0
    when duration_en ~* '^\s*(\d+)\s*years?\s*$' then (substring(duration_en from '(\d+)'))::int * 365
    when duration_en ~* '^\s*(\d+)\s*months?\s*$' then case when (substring(duration_en from '(\d+)'))::int = 12 then 365 else (substring(duration_en from '(\d+)'))::int * 30 end
    when duration_en ~* '^\s*(\d+)\s*weeks?\s*$' then (substring(duration_en from '(\d+)'))::int * 7
    when duration_en ~* '^\s*(\d+)\s*days?\s*$' then (substring(duration_en from '(\d+)'))::int
    else null
  end
where duration_days is null and duration_en is not null;

-- delivered orders get an end date from their pack
update public.orders o set ends_at = case when p.duration_days = 0 then null else o.delivered_at + make_interval(days => p.duration_days) end
from public.products p
where p.id = o.product_id and o.ends_at is null and o.delivered_at is not null and p.duration_days is not null and p.duration_days > 0;

-- live support chat (customer ↔ admins through the bot)
create table if not exists public.support_messages (
  id          bigserial primary key,
  user_id     bigint not null references public.users(id) on delete cascade,
  from_admin  boolean not null default false,
  admin_id    uuid,
  text        text,
  file_id     text,
  created_at  timestamptz not null default now()
);
create index if not exists support_messages_user_idx on public.support_messages(user_id, created_at desc);
create index if not exists support_messages_recent_idx on public.support_messages(created_at desc);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon, authenticated;
