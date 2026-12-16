/* Plus Store X product card: logo box, name, gold price, "order now" (his Whacka ProductCard). */
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Flame } from 'lucide-react';
import type { Tile } from '@base/lib/api';
import { useBoot } from '@base/lib/boot';
import { Cover } from '@base/components/ui';
import { useTx } from './Layout';

export { tileHref, AddProductCard, TileEditTools, TileEditBar } from '@base/components/Tiles';
import { AddProductCard, TileEditBar, tileHref } from '@base/components/Tiles';
import { useEditor } from '@base/lib/edit';

/** The product's picture in his rounded "brand icon" box. */
export function BrandBox({ image, emoji, name, size = 'md' }: { image: string | null; emoji: string | null; name: string; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-20 w-20 rounded-[22px]' : 'h-14 w-14 rounded-2xl';
  return (
    <span className={`relative block shrink-0 overflow-hidden border border-accent/25 bg-black/40 shadow-[0_8px_24px_-12px_rgb(212_175_55/.45)] ${box}`}>
      <Cover image={image} emoji={emoji} name={name} size="sm" />
    </span>
  );
}

export function TileCard({ tile, index = 0, className = '' }: { tile: Tile; index?: number; className?: string }) {
  const { t, lang } = useBoot();
  const tx = useTx();
  const ed = useEditor();
  const Arrow = lang === 'ar' ? ArrowLeft : ArrowRight;
  return (
    <Link to={tileHref(tile)} style={{ animationDelay: `${Math.min(index, 8) * 60}ms` }}
      className={`anim-up press card-surface group relative flex flex-col overflow-hidden rounded-3xl p-4 transition-all duration-300 md:hover:-translate-y-1 sm:p-5 ${tile.in_stock ? '' : 'opacity-60'} ${className}`}>
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent opacity-60" />
      <div className="flex items-start gap-3">
        <BrandBox image={tile.image} emoji={tile.emoji} name={tile.name} />
        <div className="min-w-0 flex-1 pt-0.5">
          <h3 className="font-en line-clamp-2 text-[15px] font-bold leading-tight text-white transition group-hover:text-accent sm:text-[16px]">{tile.name}</h3>
          {!tile.in_stock ? <p className="mt-1 text-[11.5px] text-white/50">{t('sold_out')}</p>
            : tile.sale_percent > 0 ? <p className="mt-1 inline-flex items-center gap-1 text-[11.5px] font-bold text-accent"><Flame size={11} /> −{Math.round(tile.sale_percent)}%</p> : null}
        </div>
      </div>
      <div className="mt-auto pt-4">
        <div className="flex items-baseline gap-1.5">
          {tile.kind === 'group' && tile.price_label && <span className="text-[11px] text-white/50">{t('from')}</span>}
          <span className="font-en gold-text text-[22px] font-black leading-none sm:text-[26px]">{tile.price_label ?? '—'}</span>
          {tile.original_label && <s className="font-en text-xs text-white/40">{tile.original_label}</s>}
        </div>
        {/* the owner, in edit mode: edit / remove instead of "order now" */}
        {ed ? <TileEditBar tile={tile} className="mt-3" /> : (
          <span className={`mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border text-[13px] font-bold transition ${
            tile.in_stock ? 'border-accent/40 bg-accent/[.08] text-accent group-hover:bg-accent/15' : 'border-white/10 text-white/45'}`}>
            {tile.in_stock ? tx('Order now', 'اطلب الآن') : t('sold_out')} {tile.in_stock && <Arrow size={14} />}
          </span>
        )}
      </div>
    </Link>
  );
}

export function TileGrid({ tiles, add }: { tiles: Tile[]; add?: { categoryId?: string | null } }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
      {tiles.map((x, i) => <TileCard key={`${x.kind}:${x.id}`} tile={x} index={i} />)}
      {add && <AddProductCard categoryId={add.categoryId} className="min-h-[190px]" />}
    </div>
  );
}

export function TileRail({ tiles }: { tiles: Tile[] }) {
  return <TileGrid tiles={tiles.slice(0, 6)} />;
}
