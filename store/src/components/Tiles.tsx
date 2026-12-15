import { Link } from 'react-router-dom';
import type { Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Art } from './ui';

export function tileHref(t: Tile): string {
  return t.kind === 'group' ? `/g/${t.id}` : `/p/${t.id}`;
}

export function TileCard({ tile }: { tile: Tile }) {
  const { t } = useBoot();
  return (
    <Link to={tileHref(tile)} className="group panel flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/5">
      <div className="relative aspect-[4/3] overflow-hidden border-b border-line dark:border-line-dark">
        <Art image={tile.image} emoji={tile.emoji} name={tile.name} className="transition duration-300 group-hover:scale-[1.03]" />
        {tile.sale_percent > 0 && tile.in_stock && (
          <span className="chip absolute start-3 top-3 bg-rose-500 text-white">{t('sale_off', { p: Math.round(tile.sale_percent) })}</span>
        )}
        {!tile.in_stock && <span className="chip absolute start-3 top-3 bg-zinc-900/80 text-white">{t('sold_out')}</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug sm:text-[15px]">{tile.name}</h3>
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-2">
          {tile.kind === 'group' && tile.price_label && <span className="text-xs muted">{t('from')}</span>}
          <span className="text-[15px] font-bold text-accent">{tile.price_label ?? '—'}</span>
          {tile.original_label && <s className="text-xs muted">{tile.original_label}</s>}
        </div>
      </div>
    </Link>
  );
}

export function TileGrid({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
      {tiles.map((x) => <TileCard key={`${x.kind}:${x.id}`} tile={x} />)}
    </div>
  );
}
