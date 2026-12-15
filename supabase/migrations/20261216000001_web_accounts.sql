-- Website accounts by email (docs/WEBSITE.md): a customer can sign up on the store with an email and
-- password (Supabase Auth) and connect their Telegram later. Customers are keyed by their Telegram id
-- everywhere, so an email-only customer gets an id from a range Telegram never uses (chat ids fit in
-- 52 bits, |id| < 4.6e15): -5e15 and below. Messages to those ids are never sent (src/lib/telegram.ts).

alter table public.users add column if not exists auth_user_id uuid unique references auth.users(id) on delete set null;
alter table public.users add column if not exists email text;
create index if not exists users_email_idx on public.users (lower(email));

create sequence if not exists public.web_user_id_seq
  as bigint increment by -1
  minvalue -9000000000000000 maxvalue -5000000000000001 start with -5000000000000001;
revoke all on sequence public.web_user_id_seq from public, anon, authenticated;
grant usage, select on sequence public.web_user_id_seq to service_role;

-- One-time Telegram codes from the store: 'login' signs a browser in with the Telegram account that
-- confirms it in the bot; 'link' connects that Telegram account to a signed-in email account.
create table if not exists public.web_links (
  code_hash    text primary key,                  -- sha256 of the code in the t.me link
  poll_hash    text not null unique,              -- sha256 of the browser's secret (only that browser gets the session)
  kind         text not null check (kind in ('login', 'link')),
  user_id      bigint references public.users(id) on delete cascade, -- link: the email account
  market       text,
  telegram_id  bigint,                            -- set when confirmed in the bot
  confirmed_at timestamptz,
  used_at      timestamptz,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now()
);
create index if not exists web_links_expires_idx on public.web_links (expires_at);
alter table public.web_links enable row level security;
revoke all on public.web_links from anon, authenticated;

-- A new email-only customer.
create or replace function public.create_web_user(p_auth uuid, p_email text, p_name text, p_lang text, p_market text)
returns public.users
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.users;
begin
  select * into row from public.users where auth_user_id = p_auth;
  if found then
    return row;
  end if;
  insert into public.users (id, auth_user_id, email, first_name, lang, market, blocked_bot)
  values (
    nextval('public.web_user_id_seq'),
    p_auth,
    lower(p_email),
    nullif(left(coalesce(p_name, ''), 64), ''),
    case when p_lang in ('en', 'ar') then p_lang else 'en' end,
    coalesce(nullif(p_market, ''), 'global'),
    true -- not reachable on Telegram until connected
  )
  returning * into row;
  return row;
end;
$$;

-- Connect an email account (p_from, negative id) to a Telegram customer (p_into): everything that
-- belongs to p_from moves over, the wallet and counters add up, the email login follows, p_from goes.
-- Rows that would break a one-per-customer rule (a promo code used by both, the same favourite)
-- stay with p_into.
create or replace function public.merge_web_user(p_from bigint, p_into bigint)
returns public.users
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.users;
  t public.users;
  r record;
  rr record;
begin
  if p_from > -5000000000000000 or p_into <= 0 then
    raise exception 'BAD_MERGE';
  end if;
  select * into f from public.users where id = p_from for update;
  select * into t from public.users where id = p_into for update;
  if f.id is null or t.id is null then
    raise exception 'USER_NOT_FOUND';
  end if;
  if t.auth_user_id is not null and t.auth_user_id is distinct from f.auth_user_id then
    raise exception 'ALREADY_LINKED';
  end if;

  for r in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.users'::regclass
      and array_length(c.conkey, 1) = 1
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_into, p_from;
    exception when unique_violation then
      -- one row at a time: a row that clashes with one p_into already has is dropped
      for rr in execute format('select ctid from %s where %I = $1', r.tbl, r.col) using p_from loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', r.tbl, r.col) using p_into, rr.ctid;
        exception when unique_violation then
          execute format('delete from %s where ctid = $1', r.tbl) using rr.ctid;
        end;
      end loop;
    end;
  end loop;

  update public.users set auth_user_id = null where id = p_from;
  update public.users set
    auth_user_id        = f.auth_user_id,
    email               = coalesce(f.email, t.email),
    balance             = t.balance + f.balance,
    points              = t.points + f.points,
    referral_earned     = t.referral_earned + f.referral_earned,
    referrals_count     = t.referrals_count + f.referrals_count,
    total_spent         = t.total_spent + f.total_spent,
    total_deposited     = t.total_deposited + f.total_deposited,
    orders_count        = t.orders_count + f.orders_count,
    discount_percent    = greatest(t.discount_percent, f.discount_percent),
    first_order_used_at = coalesce(least(t.first_order_used_at, f.first_order_used_at), t.first_order_used_at, f.first_order_used_at),
    referrer_id         = case
                            when t.referrer_id is not null and t.referrer_id <> p_from then t.referrer_id
                            when f.referrer_id = p_into then null
                            else f.referrer_id
                          end
  where id = p_into
  returning * into t;
  delete from public.users where id = p_from;
  return t;
end;
$$;

revoke all on function public.create_web_user(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_web_user(uuid, text, text, text, text) to service_role;
revoke all on function public.merge_web_user(bigint, bigint) from public, anon, authenticated;
grant execute on function public.merge_web_user(bigint, bigint) to service_role;
