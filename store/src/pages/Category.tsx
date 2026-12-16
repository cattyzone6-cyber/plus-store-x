import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, type Category, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { AddProductCard, TileGrid } from '../components/Tiles';
import { EditPen, useEditor } from '../lib/edit';
import { Cover, ErrorBox, GridSkeleton, Skeleton } from '../components/ui';

export function BackLink({ to, label }: { to: string; label: string }) {
  const { lang } = useBoot();
  const Icon = lang === 'ar' ? ChevronRight : ChevronLeft;
  return (
    <Link to={to} className="-ms-1.5 mb-4 inline-flex h-9 items-center gap-1 rounded-lg pe-3 ps-1.5 text-sm font-semibold text-muted transition hover:bg-surface-2 hover:text-ink">
      <Icon className="h-4 w-4" /> {label}
    </Link>
  );
}

export function CategoryPage() {
  const { id = '' } = useParams();
  const { boot, t, lang } = useBoot();
  const ed = useEditor();
  const q = useQuery({
    queryKey: ['category', id, lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ category: Category; subcategories: Category[]; items: Tile[] }>(`/categories/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) {
    return <div className="space-y-6"><Skeleton className="h-24 rounded-3xl" /><GridSkeleton /></div>;
  }
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { category, subcategories, items } = q.data;

  return (
    <div>
      <BackLink to={category.parent_id ? `/c/${category.parent_id}` : '/'} label={t('back')} />
      <header className="mb-8 flex items-center gap-4 sm:gap-5">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-line sm:h-20 sm:w-20 sm:rounded-3xl"><Cover image={category.image} emoji={category.emoji} name={category.name} size="sm" /></div>
        <div className="min-w-0">
          <h1 className="text-3xl font-bold sm:text-4xl">{category.name}</h1>
          <p className="mt-1 text-sm text-muted">{category.description || t('items_count', { n: items.length })}</p>
          {ed && (
            <div className="mt-3 flex flex-wrap gap-2">
              <EditPen label={ed.tx('Edit section', 'تعديل القسم')} onClick={() => ed.open({ type: 'section', id: category.id })} />
              <button type="button" onClick={() => ed.open({ type: 'removeSection', id: category.id, name: category.name })}
                className="edit-pop inline-flex h-8 items-center gap-1.5 rounded-full border border-red-400/40 px-3 text-[12.5px] font-bold text-red-400 transition hover:bg-red-500/10 active:scale-95">
                {ed.tx('Remove section', 'شيل القسم')}
              </button>
            </div>
          )}
        </div>
      </header>
      {subcategories.length > 0 && (
        <div className="rail mb-8 sm:mx-0 sm:flex-wrap sm:px-0">
          {subcategories.map((s) => (
            <Link key={s.id} to={`/c/${s.id}`} className="inline-flex h-10 shrink-0 snap-start items-center gap-2 rounded-full border border-line pe-4 ps-1.5 text-sm font-medium text-muted transition hover:border-ink/50 hover:text-ink">
              <span className="h-7 w-7 overflow-hidden rounded-full"><Cover image={s.image} emoji={s.emoji} name={s.name} size="sm" /></span>
              {s.name}
            </Link>
          ))}
        </div>
      )}
      {items.length ? <TileGrid tiles={items} add={{ categoryId: category.id }} />
        : ed ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"><AddProductCard categoryId={category.id} /></div>
        : !subcategories.length && <p className="text-muted">{t('home_empty')}</p>}
    </div>
  );
}
