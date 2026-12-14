-- Bybit UID transfers: deposits use method 'bybit_uid' (docs/MARKETS.md, payments).
alter table public.deposits drop constraint if exists deposits_method_check;
alter table public.deposits add constraint deposits_method_check
  check (method in ('binance_pay','binance_id','bybit_uid','nowpayments','shamcash','admin') or method ~ '^c_[a-z0-9][a-z0-9-]{1,30}$');
