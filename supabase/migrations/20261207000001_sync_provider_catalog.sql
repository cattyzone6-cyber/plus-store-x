-- Compare and write the provider snapshot in Postgres. Return only counters and
-- changes relevant to the store, not every row in the upstream catalog.
create function public.sync_provider_catalog(p_provider_id uuid, p_feed jsonb, p_force boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  synced_at timestamptz := statement_timestamp();
  result jsonb;
begin
  -- Serialize catalog writes for the same provider without locking other providers.
  perform 1 from public.providers where id = p_provider_id for no key update;
  if not found then
    raise exception 'PROVIDER_NOT_FOUND';
  end if;

  with feed as materialized (
    select f.*, (f.stock is null or f.stock > 0) as available
    from jsonb_populate_recordset(null::public.provider_products, p_feed) f
  ), compared as materialized (
    select f.*, old.id as previous_id, old.cost as previous_cost,
           old.is_removed as was_removed, old.last_changed_at as previous_changed_at,
           (old.id is not null and f.available and (not old.is_available or old.is_removed)) as restocked,
           (f.available is distinct from old.is_available or f.stock is distinct from old.stock) as stock_changed,
           f.cost is distinct from old.cost as cost_changed,
           row(f.name, f.description, f.image_url, f.emoji, f.delivery_kind, f.raw_type,
               f.warranty_days, f.requirements, f.price_tiers, f.promotions, f.cost_original, f.cost_currency)
             is distinct from
           row(old.name, old.description, old.image_url, old.emoji, old.delivery_kind, old.raw_type,
               old.warranty_days, old.requirements, old.price_tiers, old.promotions, old.cost_original, old.cost_currency)
             as details_changed,
           f.sold is distinct from old.sold as sold_changed
    from feed f
    left join public.provider_products old
      on old.provider_id = p_provider_id and old.external_id = f.external_id
  ), saved as (
    insert into public.provider_products (
      provider_id, external_id, name, description, image_url, emoji, delivery_kind, raw_type,
      cost, cost_original, cost_currency, stock, sold, warranty_days, requirements, price_tiers, promotions,
      is_available, last_seen_at, last_changed_at
    )
    select p_provider_id, external_id, name, description, image_url, emoji, delivery_kind, raw_type,
           cost, cost_original, cost_currency, stock, sold, warranty_days, requirements, price_tiers, promotions,
           available, synced_at, case when details_changed then synced_at else previous_changed_at end
    from compared
    where previous_id is null or was_removed or stock_changed or cost_changed or details_changed or sold_changed
    on conflict (provider_id, external_id) do update set
      name = excluded.name, description = excluded.description, image_url = excluded.image_url,
      emoji = excluded.emoji, delivery_kind = excluded.delivery_kind, raw_type = excluded.raw_type,
      cost = excluded.cost, cost_original = excluded.cost_original, cost_currency = excluded.cost_currency,
      stock = excluded.stock, sold = excluded.sold, warranty_days = excluded.warranty_days,
      requirements = excluded.requirements, price_tiers = excluded.price_tiers, promotions = excluded.promotions,
      is_available = excluded.is_available, is_removed = false, removed_at = null, raw = null,
      last_seen_at = excluded.last_seen_at, last_changed_at = excluded.last_changed_at
  ), removed as (
    update public.provider_products pp
    set is_removed = true, is_available = false, removed_at = synced_at
    where pp.provider_id = p_provider_id and not pp.is_removed
      and not exists (select 1 from feed f where f.external_id = pp.external_id)
    returning pp.id, pp.external_id, pp.name
  ), affected as (
    select previous_id as id, external_id, name, cost, previous_cost,
           (p_force or details_changed or was_removed) as refresh_info, restocked, false as removed
    from compared
    where previous_id is not null and (p_force or details_changed or restocked or was_removed or cost_changed)
    union all
    select id, external_id, name, null, null, false, false, true from removed
  ), linked as (
    select a.*, s.product_ids
    from affected a
    cross join lateral (
      select array_agg(ps.product_id) as product_ids
      from public.product_sources ps where ps.provider_product_id = a.id
    ) s
    where s.product_ids is not null
  )
  select jsonb_build_object(
    'stats', (select jsonb_build_object(
      'total', count(*),
      'added', count(*) filter (where previous_id is null),
      'updated', count(*) filter (where previous_id is not null and details_changed),
      'restored', count(*) filter (where was_removed),
      'priceChanged', count(*) filter (where cost_changed and cost is not null and previous_cost is not null),
      'removed', (select count(*) from removed)
    ) from compared),
    'linked', coalesce((select jsonb_agg(to_jsonb(linked)) from linked), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

revoke execute on function public.sync_provider_catalog(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.sync_provider_catalog(uuid, jsonb, boolean) to service_role;
