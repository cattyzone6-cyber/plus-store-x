-- Run with psql -v ON_ERROR_STOP=1 against a disposable migrated database.
begin;

do $$
declare
  provider uuid;
  other_provider uuid;
  pack uuid;
  pp uuid;
  feed jsonb := '[
    {"external_id":"linked","name":"Linked","delivery_kind":"instant","requirements":{},"cost_currency":"USD","cost":10,"stock":0},
    {"external_id":"unlinked","name":"Unlinked","delivery_kind":"instant","requirements":{},"cost_currency":"USD","cost":5,"stock":9}
  ]';
  delta jsonb;
begin
  assert not has_function_privilege('anon', 'public.sync_provider_catalog(uuid,jsonb,boolean)', 'execute');
  assert not has_function_privilege('authenticated', 'public.sync_provider_catalog(uuid,jsonb,boolean)', 'execute');
  assert has_function_privilege('service_role', 'public.sync_provider_catalog(uuid,jsonb,boolean)', 'execute');

  insert into public.providers (name, kind, base_url) values ('Provider', 'ventebot', 'https://example.test') returning id into provider;
  insert into public.providers (name, kind, base_url) values ('Other', 'ventebot', 'https://example.test') returning id into other_provider;
  insert into public.products (name_en) values ('Pack') returning id into pack;
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'stats' @> '{"added":2,"total":2}', delta::text;
  perform public.sync_provider_catalog(other_provider, feed, false);
  select id into strict pp from public.provider_products where provider_id = provider and external_id = 'linked';
  insert into public.product_sources (product_id, kind, provider_product_id) values (pack, 'provider', pp);
  update public.provider_products set is_new = false where id = pp;

  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'linked' = '[]'::jsonb and delta->'stats' @> '{"added":0,"updated":0,"removed":0,"restored":0,"priceChanged":0}', delta::text;
  delta := public.sync_provider_catalog(provider, feed, true);
  assert jsonb_array_length(delta->'linked') = 1 and delta->'linked'->0 @> jsonb_build_object('id', pp, 'product_ids', array[pack], 'refresh_info', true), delta::text;

  feed := jsonb_set(feed, '{1,stock}', '8');
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'linked' = '[]'::jsonb, delta::text;
  assert (select stock = 8 from public.provider_products where provider_id = provider and external_id = 'unlinked');
  assert (select stock = 9 from public.provider_products where provider_id = other_provider and external_id = 'unlinked');

  feed := jsonb_set(feed, '{0,price_tiers}', '[{"min_qty":2,"price":9}]');
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'stats' @> '{"updated":1}', delta::text;
  assert (select price_tiers @> '[{"min_qty":2,"price":9}]' and not is_new from public.provider_products where id = pp);
  feed := jsonb_set(feed, '{0,promotions}', '[{"name":"Sale"}]');
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'stats' @> '{"updated":1}', delta::text;
  assert (select promotions @> '[{"name":"Sale"}]' from public.provider_products where id = pp);

  feed := jsonb_set(jsonb_set(feed, '{0,cost}', '11'), '{0,stock}', '3');
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'stats' @> '{"priceChanged":1}', delta::text;
  assert delta->'linked'->0 @> '{"restocked":true,"previous_cost":10,"cost":11}', delta::text;

  delta := public.sync_provider_catalog(provider, feed - 0, false);
  assert delta->'stats' @> '{"removed":1}' and delta->'linked'->0 @> '{"removed":true}', delta::text;
  assert (select is_removed and not is_available from public.provider_products where id = pp);
  delta := public.sync_provider_catalog(provider, feed - 0, false);
  assert delta->'stats' @> '{"removed":0}' and delta->'linked' = '[]'::jsonb, delta::text;
  delta := public.sync_provider_catalog(provider, feed, false);
  assert delta->'stats' @> '{"added":0,"restored":1}' and delta->'linked'->0 @> jsonb_build_object('id', pp, 'restocked', true), delta::text;
  assert (select is_available and not is_removed and not is_new from public.provider_products where id = pp);
end;
$$;

rollback;
