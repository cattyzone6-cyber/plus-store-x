import type { Pack } from './api';
import type { TKey } from './i18n';

type T = (key: TKey, vars?: Record<string, string | number>) => string;

function span(min: number, ar: boolean): string {
  if (min < 60) return ar ? `${min} دقيقة` : `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return ar ? (h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${h} ساعات`) : `${h} h`;
  const d = Math.round(h / 24);
  return ar ? (d === 1 ? 'يوم' : d === 2 ? 'يومين' : `${d} أيام`) : `${d} ${d === 1 ? 'day' : 'days'}`;
}

/** How a pack is delivered, for the chips on the product page: instant, or by the store's team. */
export function deliveryLabel(t: T, lang: string, pack: Pick<Pack, 'manual' | 'eta_minutes'> | undefined): string {
  if (!pack?.manual) return t('instant');
  return pack.eta_minutes ? t('by_hand_eta', { t: span(pack.eta_minutes, lang === 'ar') }) : t('by_hand');
}

/** The longer line for the "How you get it" box. */
export function deliveryText(t: T, pack: Pick<Pack, 'manual'> | undefined): string {
  return pack?.manual ? t('delivery_hand_d') : t('delivery_instant_d');
}
