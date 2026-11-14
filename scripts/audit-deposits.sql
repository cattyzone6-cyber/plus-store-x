-- READ-ONLY. Database side of the deposit audit (run in the Supabase SQL editor, or psql with a
-- read-only role). Lists NOWPayments / Binance Pay deposits whose credit was decided on the old,
-- unverified webhook path, and flags the ones that are suspicious from our own records alone.
-- For the provider side, run scripts/audit-deposits.mjs (it asks NOWPayments / Binance Pay).
begin read only;

select
  d.id,
  d.user_id,
  d.method,
  d.created_at,
  d.paid_at,
  d.reference,
  d.external_id,
  d.status,
  d.amount_usd,
  d.fee_usd,
  d.pay_amount,
  d.credited_amount,
  d.meta ->> 'now_status'       as now_status_at_credit,
  d.meta ->> 'actually_paid'    as now_actually_paid,
  d.meta ->> 'binance_status'   as binance_status_at_credit,
  d.meta ->> 'binance_biz_status' as binance_webhook_status,
  case
    when d.method = 'nowpayments' and d.meta ->> 'now_status' = 'confirmed'
      then 'credited on "confirmed" (not finished)'
    when d.method = 'nowpayments' and nullif(d.meta ->> 'actually_paid', '') is not null and d.pay_amount > 0
         and abs(d.credited_amount - round(d.amount_usd * (d.meta ->> 'actually_paid')::numeric / d.pay_amount, 2)) > 0.01
      then 'credited amount differs from actually_paid'
    when d.method = 'nowpayments' and nullif(d.meta ->> 'actually_paid', '') is null
      then 'no actually_paid recorded'
    when d.method = 'binance_pay' and d.meta ? 'binance_biz_status' and not d.meta ? 'binance_status'
      then 'credited from webhook body only (no order query)'
    else ''
  end as flag
from public.deposits d
where d.method in ('nowpayments', 'binance_pay')
  and d.status = 'paid'
order by (case when d.meta ->> 'now_status' = 'confirmed' then 0 else 1 end), d.paid_at;

-- Totals per method
select method, count(*) as paid_deposits, sum(credited_amount) as credited_usd, sum(amount_usd) as requested_usd
from public.deposits
where method in ('nowpayments', 'binance_pay') and status = 'paid'
group by method;

rollback;
