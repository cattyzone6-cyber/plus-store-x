-- Free-tier lite: a 10-minute full-catalog sync burns Supabase egress and log
-- ingestion even when a store has no sales. Hourly is plenty for price/stock
-- changes; owners can still lower it per provider in the admin panel.

alter table public.providers
  alter column sync_interval_minutes set default 60;

update public.providers
  set sync_interval_minutes = 60
  where sync_interval_minutes < 60;
