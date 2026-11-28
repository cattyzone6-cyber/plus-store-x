-- Free-tier lite: frequent full-catalog syncs burn Supabase egress and log
-- ingestion even when a store has no sales. Every 2 hours (120m) is plenty for
-- price/stock changes; owners can still lower it per provider in the admin panel.

alter table public.providers
  alter column sync_interval_minutes set default 120;

update public.providers
  set sync_interval_minutes = 120
  where sync_interval_minutes < 120;
