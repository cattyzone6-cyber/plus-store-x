-- Targeted indexes for hot cron & sync queries so Postgres avoids sorting
-- thousands of provider_products or scanning deposits/products/sources.

create index if not exists provider_products_provider_id_idx
  on public.provider_products(provider_id, id);

create index if not exists product_sources_product_idx
  on public.product_sources(product_id);

create index if not exists products_restocked_idx
  on public.products(restocked_at)
  where restocked_at is not null and is_active = true;

create index if not exists deposits_order_idx
  on public.deposits(order_id)
  where order_id is not null;
