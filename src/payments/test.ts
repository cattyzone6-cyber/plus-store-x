import type { Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { DepositMethod } from '../types';
import { customSecretKey, getSecret } from '../lib/settings';
import { validatePaymentSpec } from '../lib/spec';
import { customConfig, customIdOf } from './custom';
import { binancePayRequest } from './binancePay';
import { fetchPayTransactions } from './binanceId';
import { apiBase, enabledCoins } from './nowpayments';
import { fetchInternalDeposits } from './bybitUid';
import { ghcashKey, receivingWallet } from './ghcash';
import { fetchJson, GatewayError } from './util';

// "Test keys" for the admin panel: one harmless, read-only call per gateway that tells
// whether the provider accepts the saved keys from this Worker.

export interface KeyTestResult {
  ok: boolean;
  message: string;
}

const BINANCE_PAY_HINTS: Record<string, string> = {
  '400002': 'Signature rejected — the Secret Key does not match the API Key (re-paste both).',
  '400004': 'Binance does not accept this API Key from Cloudflare. Use a Binance Pay MERCHANT API key (merchant.binance.com → Developers → API Keys), not a normal Binance account key, and remove any IP whitelist on it (Cloudflare has no fixed IP).',
  '400003': 'Timestamp rejected — try again.',
};

function binanceCode(e: unknown): string | null {
  const msg = e instanceof Error ? e.message : String(e);
  return /"code":"(\d+)"/.exec(msg)?.[1] ?? /Binance Pay (\d+)/.exec(msg)?.[1] ?? null;
}

export async function testGatewayKeys(env: Env, s: AppSettings, method: DepositMethod): Promise<KeyTestResult> {
  const customId = customIdOf(method);
  if (customId) return testCustomGateway(env, s, customId);
  try {
    if (method === 'binance_pay') {
      // querying an order that cannot exist: valid keys get "order not found", invalid keys get 4000xx
      try {
        await binancePayRequest(env, '/binancepay/openapi/v2/order/query', { merchantTradeNo: `KEYTEST${Date.now()}` });
        return { ok: true, message: 'Binance Pay accepted the keys.' };
      } catch (e) {
        if (e instanceof GatewayError && e.message === 'NOT_CONFIGURED') return { ok: false, message: 'API Key and Secret Key are not saved yet.' };
        const code = binanceCode(e);
        if (code && BINANCE_PAY_HINTS[code]) return { ok: false, message: `${code}: ${BINANCE_PAY_HINTS[code]}` };
        if (code) return { ok: true, message: `Keys accepted (Binance answered ${code} for the test order, as expected).` };
        return { ok: false, message: (e as Error).message.slice(0, 300) };
      }
    }
    if (method === 'binance_id') {
      const txs = await fetchPayTransactions(env, Date.now() - 24 * 3600_000);
      return { ok: true, message: `Read-only key works — ${txs.length} Pay transfer(s) in the last 24h.` };
    }
    if (method === 'bybit_uid') {
      const recs = await fetchInternalDeposits(env, Date.now() - 24 * 3600_000);
      return { ok: true, message: `Read-only key works — ${recs.length} internal transfer(s) in the last 24h.` };
    }
    if (method === 'shamcash') {
      if (!(await ghcashKey(env))) return { ok: false, message: 'GH-Cash API key (ghcash_api_key) is not saved yet.' };
      const w = await receivingWallet(env, s);
      return { ok: w.status === 'active' || !w.status, message: `GH-Cash works — receiving wallet #${w.id} (${w.address.slice(0, 6)}…${w.address.slice(-4)}), ${w.status ?? 'unknown'}.` };
    }
    if (method === 'nowpayments') {
      const key = await getSecret(env, 'nowpayments_api_key');
      if (!key) return { ok: false, message: 'API key is not saved yet.' };
      const base = apiBase(s);
      const r = await fetchJson<{ selectedCurrencies?: string[] }>(`${base}/merchant/coins`, { headers: { 'x-api-key': key } });
      const enabled = (r.selectedCurrencies ?? []).map((c) => c.toLowerCase());
      const ipn = await getSecret(env, 'nowpayments_ipn_secret');
      const notes: string[] = [];
      let allEnabled = true;
      // every coin the customer can pick: enabled at NOWPayments, and its own minimum in USD
      for (const coin of enabledCoins(s).slice(0, 6)) {
        if (enabled.length && !enabled.includes(coin)) { allEnabled = false; notes.push(`${coin} is not enabled in your NOWPayments coin settings.`); continue; }
        try {
          const m = await fetchJson<{ fiat_equivalent?: number }>(`${base}/min-amount?currency_from=${coin}&fiat_equivalent=usd`, { headers: { 'x-api-key': key } });
          const minUsd = Number(m.fiat_equivalent);
          if (minUsd > 0) notes.push(`${coin}: minimum about $${minUsd.toFixed(2)}${s.payments.nowpayments.min_amount < minUsd ? ' — raise the NOWPayments minimum in Payments to at least this' : ''}.`);
        } catch { /* informational only */ }
      }
      if (!ipn) notes.push('IPN secret is missing (payments will only be confirmed by polling).');
      return { ok: allEnabled && !!ipn, message: `API key works (${enabledCoins(s).join(', ')}). ${notes.join(' ')}`.trim() };
    }
    return { ok: false, message: 'Nothing to test for this method.' };
  } catch (e) {
    const msg = e instanceof GatewayError && e.message === 'NOT_CONFIGURED' ? 'Keys are not saved yet.' : (e as Error).message;
    return { ok: false, message: msg.slice(0, 300) };
  }
}

/**
 * Custom gateway: the definition is valid, the secrets it needs are saved, and the API host
 * answers (one GET to the base URL — nothing is created or charged).
 */
async function testCustomGateway(env: Env, s: AppSettings, id: string): Promise<KeyTestResult> {
  const cfg = customConfig(s, id);
  if (!cfg) return { ok: false, message: 'Gateway not found.' };
  const v = validatePaymentSpec(cfg.spec);
  if (!v.ok) return { ok: false, message: `Invalid API definition: ${v.errors.slice(0, 3).join('; ')}` };
  const spec = v.spec;
  const notes: string[] = [];
  if (spec.auth.type !== 'none' && !(await getSecret(env, customSecretKey(id, 'token')))) notes.push('API token is not saved yet.');
  if (spec.webhook && spec.webhook.signature.type !== 'none' && !(await getSecret(env, customSecretKey(id, 'webhook_secret')))) notes.push('Webhook secret is missing (payments will only be confirmed by polling).');
  if (!spec.status && !spec.webhook) notes.push('The definition has no status endpoint and no webhook, so payments cannot be confirmed automatically.');
  const base = (cfg.base_url || spec.base_url || '').trim();
  if (!base) return { ok: false, message: 'No base URL: set one on the gateway or in the definition.' };
  let reach = '';
  try {
    const res = await fetch(base, { method: 'GET', signal: AbortSignal.timeout(10_000) });
    reach = `API host answers (HTTP ${res.status}).`;
  } catch (e) {
    return { ok: false, message: `Cannot reach ${new URL(base).host}: ${(e as Error).message}`.slice(0, 300) };
  }
  const ok = !notes.some((n) => n.startsWith('API token'));
  return { ok, message: [`Definition OK (${spec.name} v${spec.version}).`, reach, ...notes].join(' ') };
}
