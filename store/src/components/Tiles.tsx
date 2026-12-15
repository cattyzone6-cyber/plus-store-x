import { Link } from 'react-router-dom';
import type { Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Cover } from './ui';

export function tileHref(t: Tile): string {
  return t.kind === 'group' ? `/g/${t.id}` : `/p/${t.id}`;
}

export function TileCard({ tile, className = '' }: { tile: Tile; className?: string }) {
  const { t, lang } = useBoot();
  return (
    <Link to={tileHref(tile)} className={`group flex flex-col overflow-hidden rounded-[18px] border border-line bg-surface transition duration-300 hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface-2 ${className}`}>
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
    </Link>
  );
}

export function TileGrid({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
      {tiles.map((x) => <TileCard key={`${x.kind}:${x.id}`} tile={x} />)}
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
