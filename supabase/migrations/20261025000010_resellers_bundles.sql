-- Resellers (lower margin), bundles (several packs bought together at a discount) and
-- customer favorites (with a price-drop alert).

-- ── resellers ──
alter table public.users add column if not exists is_reseller boolean not null default false;

-- ── bundles ──
create table if not exists public.bundles (
  id               uuid primary key default gen_random_uuid(),
  name_en          text not null,
  name_ar          text,
  description_en   text,
  description_ar   text,
  emoji            text,
  image_url        text,
  category_id      uuid references public.categories(id) on delete set null,
  discount_percent numeric(5,2) not null default 10 check (discount_percent >= 0 and discount_percent <= 90),
  is_active        boolean not null default true,
  sort             integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists bundles_category_idx on public.bundles(category_id, is_active, sort);
alter table public.bundles enable row level security;
revoke all on public.bundles from anon, authenticated;
create trigger bundles_touch before update on public.bundles for each row execute function public.touch_updated_at();

create table if not exists public.bundle_items (
  bundle_id  uuid not null references public.bundles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  qty        integer not null default 1 check (qty > 0 and qty <= 100),
  sort       integer not null default 0,
  primary key (bundle_id, product_id)
);
create index if not exists bundle_items_product_idx on public.bundle_items(product_id);
alter table public.bundle_items enable row level security;
revoke all on public.bundle_items from anon, authenticated;

-- each pack of a bundle purchase is its own order, linked to the bundle
alter table public.orders add column if not exists bundle_id uuid references public.bundles(id) on delete set null;
create index if not exists orders_bundle_idx on public.orders(bundle_id) where bundle_id is not null;

-- One row per bundle purchase attempt (idempotency: a double-tapped "Pay" charges once).
create table if not exists public.bundle_purchases (
  key        text primary key,
  user_id    bigint not null references public.users(id) on delete cascade,
  bundle_id  uuid references public.bundles(id) on delete set null,
  order_ids  bigint[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.bundle_purchases enable row level security;
revoke all on public.bundle_purchases from anon, authenticated;

-- One wallet debit for the whole bundle, then one paid order per pack.
-- p_items: [{product_id, product_name, quantity, unit_price, original_unit_price, subtotal, total,
--            warranty_days, code, user_discount_percent}] — priced by the app.
-- p_key: idempotency key (one per confirm screen). The same key again returns the orders of
-- the first call and charges nothing; a concurrent second call waits on the key's row lock.
create or replace function public.bundle_pay(p_user_id bigint, p_bundle_id uuid, p_items jsonb, p_key text)
returns setof public.orders
language plpgsql as $$
declare
  v_total numeric := 0;
  v_name  text;
  v_n     integer;
  v_new   integer;
  it      jsonb;
begin
  if p_key is null or length(p_key) < 8 then raise exception 'IDEMPOTENCY_REQUIRED'; end if;
  insert into public.bundle_purchases (key, user_id, bundle_id) values (p_key, p_user_id, p_bundle_id)
  on conflict (key) do nothing;
  get diagnostics v_new = row_count;
  if v_new = 0 then
    return query
      select o.* from public.orders o
      join public.bundle_purchases bp on o.id = any(bp.order_ids)
      where bp.key = p_key and bp.user_id = p_user_id;
    return;
  end if;

  select name_en into v_name from public.bundles where id = p_bundle_id and is_active;
  if not found then raise exception 'BUNDLE_NOT_FOUND'; end if;
  v_n := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
  if v_n = 0 then raise exception 'BUNDLE_EMPTY'; end if;

  for it in select * from jsonb_array_elements(p_items) loop
    v_total := v_total + (it->>'total')::numeric;
  end loop;
  if v_total <= 0 then raise exception 'PRICE_UNAVAILABLE'; end if;

  perform public.wallet_apply(p_user_id, -v_total, 'purchase', 'bundle', p_bundle_id::text, v_name);

  update public.users
     set total_spent = total_spent + v_total, orders_count = orders_count + v_n
   where id = p_user_id;

  return query
  with ins as (
    insert into public.orders (
      code, user_id, product_id, product_name, quantity, unit_price, original_unit_price, subtotal,
      discount_amount, total, user_discount_percent, status, payment_method, paid_at, warranty_days,
      channel, bundle_id, admin_note, inputs
    )
    select
      x->>'code', p_user_id, (x->>'product_id')::uuid, x->>'product_name', (x->>'quantity')::integer,
      (x->>'unit_price')::numeric, (x->>'original_unit_price')::numeric, (x->>'subtotal')::numeric,
      greatest((x->>'subtotal')::numeric - (x->>'total')::numeric, 0), (x->>'total')::numeric,
      coalesce((x->>'user_discount_percent')::numeric, 0), 'paid', 'wallet', now(),
      coalesce((x->>'warranty_days')::integer, 0), 'bot', p_bundle_id, 'Bundle: ' || v_name,
      coalesce(x->'inputs', '{}'::jsonb)
    from jsonb_array_elements(p_items) x
    returning *
  ), rec as (
    update public.bundle_purchases set order_ids = (select array_agg(id) from ins) where key = p_key
  )
  select * from ins;
end $$;

revoke all on function public.bundle_pay(bigint, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.bundle_pay(bigint, uuid, jsonb, text) to service_role;

-- ── favorites ──
create table if not exists public.user_favorites (
  user_id      bigint not null references public.users(id) on delete cascade,
  product_id   uuid not null references public.products(id) on delete cascade,
  price_at_add numeric(14,4),          -- public price when saved (lowered after each drop alert)
  created_at   timestamptz not null default now(),
  checked_at   timestamptz,            -- last price-drop check
  primary key (user_id, product_id)
);
create index if not exists user_favorites_check_idx on public.user_favorites(checked_at nulls first);
alter table public.user_favorites enable row level security;
revoke all on public.user_favorites from anon, authenticated;
