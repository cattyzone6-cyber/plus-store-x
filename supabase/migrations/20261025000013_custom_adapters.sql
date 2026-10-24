-- Custom payment gateways from the API library: deposits use method c_<id>
-- (id = Settings → Payments → Custom gateways, a-z 0-9 -, 2-31 characters).
-- Provider APIs from the library need no schema change (providers.kind = 'spec', definition in config).

alter table public.deposits drop constraint if exists deposits_method_check;
alter table public.deposits add constraint deposits_method_check
  check (method in ('binance_pay','binance_id','nowpayments','shamcash','admin') or method ~ '^c_[a-z0-9][a-z0-9-]{1,30}$');
