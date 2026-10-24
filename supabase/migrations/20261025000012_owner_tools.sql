-- Plus Store X — owner tools: missed searches, product funnel, customer tags, bulk markup,
-- net profit (gateway costs) in admin_profit.

-- ── searches that found nothing ──────────────────────────────────────────────
create table if not exists public.search_misses (
  query      text primary key,               -- normalised (lowercase words, single spaces)
  hits       integer not null default 1,
  first_at   timestamptz not null default now(),
  last_at    timestamptz not null default now()
);
create index if not exists search_misses_last_idx on public.search_misses(last_at desc);
alter table public.search_misses enable row level security;
revoke all on public.search_misses from anon, authenticated;

create or replace function public.search_miss_hit(p_query text)
returns void
language sql as $$
  insert into public.search_misses as m (query) values (left(p_query, 80))
  on conflict (query) do update set hits = m.hits + 1, last_at = now();
$$;
revoke all on function public.search_miss_hit(text) from public, anon, authenticated;
grant execute on function public.search_miss_hit(text) to service_role;

-- ── product funnel: daily views → checkouts → paid ──────────────────────────
create table if not exists public.product_events (
  day        date not null,
  product_id uuid not null references public.products(id) on delete cascade,
  views      integer not null default 0,
  checkouts  integer not null default 0,
  paid       integer not null default 0,
  primary key (day, product_id)
);
alter table public.product_events enable row level security;
revoke all on public.product_events from anon, authenticated;

create or replace function public.product_event(p_product_id uuid, p_kind text)
returns void
language sql as $$
  insert into public.product_events as e (day, product_id, views, checkouts, paid)
  values ((now() at time zone 'UTC')::date, p_product_id,
          (p_kind = 'view')::int, (p_kind = 'checkout')::int, (p_kind = 'paid')::int)
  on conflict (day, product_id) do update set
    views = e.views + (p_kind = 'view')::int,
    checkouts = e.checkouts + (p_kind = 'checkout')::int,
    paid = e.paid + (p_kind = 'paid')::int;
$$;
revoke all on function public.product_event(uuid, text) from public, anon, authenticated;
grant execute on function public.product_event(uuid, text) to service_role;

create or replace function public.admin_funnel(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(t order by t.views desc, t.paid desc), '[]'::jsonb) from (
    select e.product_id, max(p.name_en) as name, max(g.name_en) as product,
           sum(e.views)::int as views, sum(e.checkouts)::int as checkouts, sum(e.paid)::int as paid
      from public.product_events e
      join public.products p on p.id = e.product_id
      left join public.product_groups g on g.id = p.group_id
     where e.day >= (p_from at time zone 'UTC')::date
       and e.day <= ((p_to - interval '1 microsecond') at time zone 'UTC')::date
     group by e.product_id
     order by sum(e.views) desc
     limit 100
  ) t
$$;
revoke all on function public.admin_funnel(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_funnel(timestamptz, timestamptz) to service_role;

-- ── customer tags ────────────────────────────────────────────────────────────
alter table public.users add column if not exists tags text[] not null default '{}';
create index if not exists users_tags_idx on public.users using gin (tags);

-- ── bulk markup on packs (manual-price packs are left alone) ────────────────
-- 'set' = markup %, 'adjust' = effective markup ± value, 'clear' = back to provider / store default
create or replace function public.admin_bulk_markup(p_ids uuid[], p_action text, p_value numeric)
returns jsonb
language plpgsql as $$
declare
  v_default numeric;
  v_updated int;
  v_manual int;
begin
  select (value->>'default_markup_percent')::numeric into v_default from public.settings where key = 'pricing';
  v_default := coalesce(v_default, 20);
  select count(*) into v_manual from public.products where id = any(p_ids) and pricing_mode = 'manual';

  if p_action = 'clear' then
    update public.products set markup_percent = null, markup_fixed = null
     where id = any(p_ids) and pricing_mode = 'markup';
  elsif p_action = 'set' then
    update public.products set markup_percent = greatest(0, p_value)
     where id = any(p_ids) and pricing_mode = 'markup';
  elsif p_action = 'adjust' then
    update public.products p set markup_percent = greatest(0, coalesce(
        p.markup_percent,
        (select pr.import_markup_percent
           from public.product_sources s
           join public.provider_products pp on pp.id = s.provider_product_id
           join public.providers pr on pr.id = pp.provider_id
          where s.product_id = p.id and s.kind = 'provider' and s.is_enabled
          order by s.priority limit 1),
        v_default) + p_value)
     where p.id = any(p_ids) and p.pricing_mode = 'markup';
  else
    raise exception 'BAD_ACTION';
  end if;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated', v_updated, 'skipped_manual', v_manual);
end $$;
revoke all on function public.admin_bulk_markup(uuid[], text, numeric) from public, anon, authenticated;
grant execute on function public.admin_bulk_markup(uuid[], text, numeric) to service_role;

-- ── admin_profit: + gateway_costs and net_profit (same keys as before otherwise) ──
-- gateway cost % per method comes from settings payments.gateway_costs (default: nowpayments 0.5)
create or replace function public.admin_profit(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql stable as $$
  with base as (
    select o.id, o.product_id, o.provider_id, o.product_name,
           coalesce(o.delivered_qty, 0) as units,
           (o.total - o.refunded_amount) as revenue,
           coalesce(o.cost_total, 0) as cost,
           o.refunded_amount as refunds,
           o.delivered_at
      from public.orders o
     where o.delivered_at >= p_from and o.delivered_at < p_to
       and o.status in ('delivered','partially_delivered','refunded','partially_refunded')
  ),
  prev as (
    select (o.total - o.refunded_amount) as revenue, coalesce(o.cost_total, 0) as cost,
           o.refunded_amount as refunds, coalesce(o.delivered_qty, 0) as units
      from public.orders o
     where o.delivered_at >= p_from - (p_to - p_from) and o.delivered_at < p_from
       and o.status in ('delivered','partially_delivered','refunded','partially_refunded')
  ),
  rates as (
    select coalesce((select value->'gateway_costs' from public.settings where key = 'payments'), '{}'::jsonb) as r
  ),
  gw as (
    select d.method,
           sum(coalesce(d.credited_amount, d.amount_usd) + coalesce(d.fee_usd, 0)) as volume,
           sum((coalesce(d.credited_amount, d.amount_usd) + coalesce(d.fee_usd, 0))
               * coalesce((select (r->>d.method)::numeric from rates), case when d.method = 'nowpayments' then 0.5 else 0 end) / 100) as cost
      from public.deposits d
     where d.status = 'paid' and d.paid_at >= p_from and d.paid_at < p_to and d.method <> 'admin'
     group by d.method
  ),
  named as (
    select b.*, p.group_id, coalesce(p.name_en, b.product_name) as pack_name, g.name_en as group_name
      from base b
      left join public.products p on p.id = b.product_id
      left join public.product_groups g on g.id = p.group_id
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'totals', (
      select jsonb_build_object(
        'revenue', coalesce(sum(revenue), 0),
        'cost', coalesce(sum(cost), 0),
        'profit', coalesce(sum(revenue - cost), 0),
        'margin_percent', case when coalesce(sum(revenue), 0) > 0 then round(sum(revenue - cost) / sum(revenue) * 100, 2) end,
        'orders', count(*),
        'units', coalesce(sum(units), 0),
        'refunds', coalesce(sum(refunds), 0),
        'avg_order', case when count(*) > 0 then round(sum(revenue) / count(*), 4) end,
        'gateway_costs', (select coalesce(round(sum(cost), 4), 0) from gw),
        'net_profit', coalesce(sum(revenue - cost), 0) - (select coalesce(round(sum(cost), 4), 0) from gw)
      ) from base
    ),
    'previous', (
      select jsonb_build_object(
        'revenue', coalesce(sum(revenue), 0),
        'cost', coalesce(sum(cost), 0),
        'profit', coalesce(sum(revenue - cost), 0),
        'margin_percent', case when coalesce(sum(revenue), 0) > 0 then round(sum(revenue - cost) / sum(revenue) * 100, 2) end,
        'orders', count(*),
        'units', coalesce(sum(units), 0),
        'refunds', coalesce(sum(refunds), 0),
        'avg_order', case when count(*) > 0 then round(sum(revenue) / count(*), 4) end
      ) from prev
    ),
    'gateway_costs', coalesce((
      select jsonb_agg(jsonb_build_object('method', method, 'volume', round(volume, 2), 'cost', round(cost, 4)) order by cost desc) from gw
    ), '[]'::jsonb),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', d.day::date, 'revenue', coalesce(x.revenue, 0), 'cost', coalesce(x.cost, 0),
        'profit', coalesce(x.revenue - x.cost, 0), 'orders', coalesce(x.orders, 0)
      ) order by d.day)
        from generate_series(
               (p_from at time zone 'UTC')::date,
               ((p_to - interval '1 microsecond') at time zone 'UTC')::date,
               interval '1 day') as d(day)
        left join (
          select (delivered_at at time zone 'UTC')::date as day, sum(revenue) revenue, sum(cost) cost, count(*) orders
            from base group by 1
        ) x on x.day = d.day::date
    ), '[]'::jsonb),
    'by_product', coalesce((
      select jsonb_agg(t order by t.profit desc) from (
        select coalesce(group_id::text, coalesce(product_id::text, 'name:' || pack_name)) as key,
               max(coalesce(group_name, pack_name)) as name,
               case when group_id is not null then 'product' else 'pack' end as kind,
               sum(units) units, sum(revenue) revenue, sum(cost) cost, sum(revenue - cost) profit,
               case when sum(revenue) > 0 then round(sum(revenue - cost) / sum(revenue) * 100, 2) end as margin_percent
          from named
         group by coalesce(group_id::text, coalesce(product_id::text, 'name:' || pack_name)),
                  case when group_id is not null then 'product' else 'pack' end
         order by profit desc
         limit 50
      ) t
    ), '[]'::jsonb),
    'by_pack', coalesce((
      select jsonb_agg(t order by t.profit desc) from (
        select product_id, max(pack_name) as name, sum(units) units, sum(revenue) revenue, sum(revenue - cost) profit
          from named
         group by product_id, case when product_id is null then pack_name end
         order by profit desc
         limit 50
      ) t
    ), '[]'::jsonb),
    'by_provider', coalesce((
      select jsonb_agg(t order by t.profit desc) from (
        select b.provider_id, coalesce(max(pr.name), 'Own stock / manual') as name,
               count(*) orders, sum(b.revenue) revenue, sum(b.cost) cost, sum(b.revenue - b.cost) profit
          from base b
          left join public.providers pr on pr.id = b.provider_id
         group by b.provider_id
      ) t
    ), '[]'::jsonb)
  )
$$;

revoke all on function public.admin_profit(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_profit(timestamptz, timestamptz) to service_role;
