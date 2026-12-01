-- Free-tier egress/storage cleanup: provider_products.raw is never read by the
-- worker or admin panel, yet bloats table scans and daily pg_dump backups.
update public.provider_products
  set raw = null
  where raw is not null;
