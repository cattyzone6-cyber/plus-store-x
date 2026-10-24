-- Sales tools: ratings after delivery, scheduled flash sales, best sellers.

-- ── ratings ──────────────────────────────────────────────────────────────────
create table if not exists public.order_ratings (
  id          bigserial primary key,
  order_id    bigint not null unique references public.orders(id) on delete cascade,
  user_id     bigint not null references public.users(id) on delete cascade,
  product_id  uuid references public.products(id) on delete set null,
  group_id    uuid references public.product_groups(id) on delete set null,
  stars       smallint not null check (stars between 1 and 5),
  comment     text,
  approved    boolean not null default false,   -- shown on the landing page (owner decides)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists order_ratings_product_idx on public.order_ratings(product_id);
create index if not exists order_ratings_group_idx on public.order_ratings(group_id);
create index if not exists order_ratings_public_idx on public.order_ratings(approved, stars, created_at desc);
alter table public.order_ratings enable row level security;
revoke all on public.order_ratings from anon, authenticated;
create trigger order_ratings_touch before update on public.order_ratings for each row execute function public.touch_updated_at();

-- when the "rate your order" message was sent (once per order)
alter table public.orders add column if not exists rating_asked_at timestamptz;

-- first-order discount: the order remembers it was priced with it, and the customer can use it
-- once (claimed atomically when such an order is paid; several open checkouts can't all get it)
alter table public.orders add column if not exists first_order boolean not null default false;
alter table public.users add column if not exists first_order_used_at timestamptz;
create index if not exists orders_rating_due_idx on public.orders(delivered_at) where rating_asked_at is null and status = 'delivered';

-- average stars of a pack, or of every pack of a product group
create or replace function public.rating_summary(p_product_id uuid, p_group_id uuid)
returns jsonb
language sql stable
set search_path = public
as $$
  select jsonb_build_object('avg', coalesce(round(avg(stars)::numeric, 1), 0), 'count', count(*))
  from public.order_ratings
  where (p_group_id is not null and group_id = p_group_id)
     or (p_group_id is null and product_id = p_product_id);
$$;
revoke all on function public.rating_summary(uuid, uuid) from public, anon, authenticated;
grant execute on function public.rating_summary(uuid, uuid) to service_role;

-- ── flash sales ──────────────────────────────────────────────────────────────
create table if not exists public.flash_sales (
  id          uuid primary key default gen_random_uuid(),
  scope       text not null check (scope in ('all','category','group','product')),
  target_id   uuid,
  percent     numeric(5,2) not null check (percent > 0 and percent <= 90),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  active      boolean not null default true,
  title_en    text,
  title_ar    text,
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at),
  check ((scope = 'all') = (target_id is null))
);
create index if not exists flash_sales_live_idx on public.flash_sales(active, ends_at);
alter table public.flash_sales enable row level security;
revoke all on public.flash_sales from anon, authenticated;

-- ── best sellers ─────────────────────────────────────────────────────────────
-- delivered quantity in the last p_days: one row per product group, plus packs without a group
create or replace function public.best_sellers(p_days integer, p_limit integer)
returns table(kind text, id uuid, qty bigint)
language sql stable
set search_path = public
as $$
  select case when p.group_id is null then 'pack' else 'group' end as kind,
         coalesce(p.group_id, p.id) as id,
         sum(o.delivered_qty)::bigint as qty
  from public.orders o
  join public.products p on p.id = o.product_id and p.is_active
  left join public.product_groups g on g.id = p.group_id
  where o.status in ('delivered', 'partially_delivered')
    and o.delivered_at >= now() - make_interval(days => greatest(p_days, 1))
    and (p.group_id is null or g.is_active)
  group by 1, 2
  order by qty desc
  limit greatest(least(p_limit, 50), 1);
$$;
revoke all on function public.best_sellers(integer, integer) from public, anon, authenticated;
grant execute on function public.best_sellers(integer, integer) to service_role;
