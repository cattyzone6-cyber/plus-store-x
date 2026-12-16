import { Link } from 'react-router-dom';
import type { Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Cover } from './ui';
import { Pencil, Trash2 } from 'lucide-react';
import { AddCard, EditTools, useEditor } from '../lib/edit';

/** The owner's pencil and bin on a product card (live editing). */
export function TileEditTools({ tile }: { tile: Tile }) {
  const ed = useEditor();
  if (!ed) return null;
  return (
    <EditTools onEdit={() => ed.open({ type: 'product', kind: tile.kind, id: tile.id })}
      onDelete={() => ed.open({ type: 'removeProduct', kind: tile.kind, id: tile.id, name: tile.name })} />
  );
}

/** The same as a row of two buttons, for cards that keep their corners for the picture and name. */
export function TileEditBar({ tile, className = '' }: { tile: Tile; className?: string }) {
  const ed = useEditor();
  if (!ed) return null;
  const go = (fn: () => void) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); fn(); };
  return (
    <span className={`edit-pop flex gap-1.5 ${className}`}>
      <button type="button" onClick={go(() => ed.open({ type: 'product', kind: tile.kind, id: tile.id }))}
        className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-accent/50 bg-accent/15 text-[13px] font-bold text-accent transition hover:bg-accent/25 active:scale-95">
        <Pencil size={14} strokeWidth={2.4} /> {ed.tx('Edit', 'تعديل')}
      </button>
      <button type="button" aria-label={ed.tx('Remove', 'حذف')} onClick={go(() => ed.open({ type: 'removeProduct', kind: tile.kind, id: tile.id, name: tile.name }))}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-red-400/40 text-red-400 transition hover:bg-red-500/10 active:scale-95">
        <Trash2 size={15} strokeWidth={2.2} />
      </button>
    </span>
  );
}

/** "+ Add product" at the end of a grid (live editing). */
export function AddProductCard({ categoryId = null, className = '' }: { categoryId?: string | null; className?: string }) {
  const ed = useEditor();
  if (!ed) return null;
  return <AddCard label={ed.tx('Add product', 'إضافة منتج')} onClick={() => ed.open({ type: 'newProduct', categoryId })} className={className} />;
}

export function tileHref(t: Tile): string {
  return t.kind === 'group' ? `/g/${t.id}` : `/p/${t.id}`;
}

export function TileCard({ tile, className = '' }: { tile: Tile; className?: string }) {
  const { t, lang } = useBoot();
  return (
    <Link to={tileHref(tile)} className={`press group relative flex flex-col overflow-hidden rounded-[18px] border border-line bg-surface transition duration-300 hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface-2 ${className}`}>
      <div className="relative aspect-[5/4] overflow-hidden">
        <Cover image={tile.image} emoji={tile.emoji} name={tile.name} className={`transition duration-500 group-hover:scale-[1.04] ${tile.in_stock ? '' : 'opacity-60 grayscale'}`} />
        <div className="absolute inset-x-3 top-3 flex justify-between gap-2">
          {tile.sale_percent > 0 && tile.in_stock ? <span className="chip bg-accent text-accent-fg">−{Math.round(tile.sale_percent)}%</span> : <span />}
          {!tile.in_stock && <span className="chip border border-line bg-bg/80 text-muted backdrop-blur">{t('sold_out')}</span>}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug tracking-tight sm:text-base">{tile.name}</h3>
        <div className="mt-auto flex items-end justify-between gap-2 pt-3">
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            {tile.kind === 'group' && tile.price_label && <span className="text-xs text-faint">{t('from')}</span>}
            <span className="font-display text-lg font-bold tabular-nums leading-none">{tile.price_label ?? '—'}</span>
            {tile.original_label && <s className="text-xs tabular-nums text-faint">{tile.original_label}</s>}
          </div>
          <span className={`text-faint transition group-hover:text-accent ${lang === 'ar' ? 'group-hover:-translate-x-0.5' : 'group-hover:translate-x-0.5'}`} aria-hidden>{lang === 'ar' ? '←' : '→'}</span>
        </div>
      </div>
      <TileEditTools tile={tile} />
    </Link>
  );
}

export function TileGrid({ tiles, add }: { tiles: Tile[]; add?: { categoryId?: string | null } }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
      {tiles.map((x) => <TileCard key={`${x.kind}:${x.id}`} tile={x} />)}
      {add && <AddProductCard categoryId={add.categoryId} />}
    </div>
  );
}

/** One row of products: swipeable on phones, a grid from tablets up. */
export function TileRail({ tiles }: { tiles: Tile[] }) {
  return (
    <>
      <div className="rail sm:hidden">
        {tiles.map((x) => <TileCard key={`${x.kind}:${x.id}`} tile={x} className="w-[44%] shrink-0 snap-start" />)}
      </div>
      <div className="hidden grid-cols-3 gap-4 sm:grid lg:grid-cols-5">
        {tiles.slice(0, 10).map((x) => <TileCard key={`${x.kind}:${x.id}`} tile={x} />)}
      </div>
    </>
  );
}
