// On a product page the product's name is already the title, so each package shows only what makes it
// different: "3 أشهر · YouTube Premium" under "YouTube Premium" → "3 أشهر". The name in the database stays whole.

const SEP = /^[\s·•|:,،–—-]+|[\s·•|:,،–—-]+$/g;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The package's name without the product's name; the full name when nothing would be left. */
export function packLabel(name: string, product: string | null | undefined): string {
  const full = name.trim();
  const p = product?.trim();
  if (!p || p.length < 2) return full;
  const rest = full.replace(new RegExp(escape(p), 'iu'), ' ').replace(/\s{2,}/g, ' ').replace(SEP, '').trim();
  return rest.length >= 1 && rest !== full ? rest : full;
}
