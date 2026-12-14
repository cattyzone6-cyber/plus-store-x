import type { AppCtx } from '../env';
import type { AppSettings } from '../lib/settings';
import type { DepositMethod, DepositRow, Lang, UserRow } from '../types';

/**
 * Payment gateways create deposits (wallet top-ups). Crediting always goes through
 * services/deposits.ts → creditDeposit(), which calls the deposit_credit() SQL function
 * (idempotent) and then auto-pays a linked order if there is one.
 */

export interface CreateDepositInput {
  user: UserRow;
  amountUsd: number;      // wallet credit wanted
  orderId?: number | null; // pay this order after credit
  lang: Lang;
  /** the variant the customer picked (PaymentGateway.variants): a NOWPayments coin / network, a ShamCash currency */
  coin?: string | null;
}

/** What the bot shows the customer after creating a deposit. */
export interface DepositInstructions {
  deposit: DepositRow;
  /** Telegram HTML to show */
  html: string;
  /** optional link button (checkout page / Binance app) */
  payUrl?: string;
  /** optional image (QR) */
  imageUrl?: string;
  /** text the customer may want to copy (address / pay id / amount) */
  copyValues?: { label: string; value: string }[];
  /** the customer must upload proof (manual methods) */
  needsProof?: boolean;
  /** show an "I've paid" button that triggers check() */
  canCheck?: boolean;
}

export interface CheckResult {
  status: 'paid' | 'pending' | 'expired' | 'failed';
  creditUsd?: number;
  externalId?: string;
  meta?: Record<string, unknown>;
}

export interface PaymentVariant {
  id: string;
  label_en: string;
  label_ar: string;
}

export interface PaymentGateway {
  method: DepositMethod;
  isEnabled(s: AppSettings): boolean;
  /** min deposit for this method in USD */
  minAmount(s: AppSettings): number;
  /**
   * Choices the customer makes before the amount (NOWPayments: coin / network, ShamCash: SYP or USD).
   * With more than one the bot asks; the pick reaches create() as `coin`.
   */
  variants?(s: AppSettings): PaymentVariant[];
  create(app: AppCtx, s: AppSettings, input: CreateDepositInput): Promise<DepositInstructions>;
  /**
   * Ask the provider for the deposit's real state (cron, "I've paid" button, webhooks).
   * Must call the provider's API: a webhook body is never proof of payment.
   * `hint.externalId`: a payment id a signed webhook named (must still be proven to be this deposit's).
   */
  check?(app: AppCtx, s: AppSettings, deposit: DepositRow, hint?: { externalId?: string | null }): Promise<CheckResult>;
}
