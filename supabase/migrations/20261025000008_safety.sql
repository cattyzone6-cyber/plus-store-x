-- Safety: duplicate payment proofs, finer support permissions.

-- Telegram's stable id of the proof photo/file (file_id changes per bot/chat, file_unique_id does not)
alter table public.deposits add column if not exists proof_file_unique_id text;
create index if not exists deposits_proof_unique_idx on public.deposits(proof_file_unique_id) where proof_file_unique_id is not null;
-- normalised transaction id typed by the customer, for duplicate lookups
alter table public.deposits add column if not exists proof_key text;
create index if not exists deposits_proof_key_idx on public.deposits(proof_key) where proof_key is not null;

-- support admins: per-flag permissions (null = role defaults)
alter table public.admins add column if not exists permissions jsonb;
