import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, type Category, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { TileGrid } from '../components/Tiles';
import { Art, ErrorBox, PageLoading } from '../components/ui';

export function BackLink({ to, label }: { to: string; label: string }) {
  const { lang } = useBoot();
  const Icon = lang === 'ar' ? ChevronRight : ChevronLeft;
  return (
    <Link to={to} className="mb-4 inline-flex items-center gap-1 text-sm font-medium muted hover:text-accent">
      <Icon className="h-4 w-4" /> {label}
    </Link>
  );
}

export function CategoryPage() {
  const { id = '' } = useParams();
  const { boot, t, lang } = useBoot();
  const q = useQuery({
    queryKey: ['category', id, lang, boot.market.slug],
    queryFn: () => api<{ category: Category; subcategories: Category[]; items: Tile[] }>(`/categories/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) return <PageLoading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { category, subcategories, items } = q.data;

  return (
    <div>
      <BackLink to={category.parent_id ? `/c/${category.parent_id}` : '/'} label={t('back')} />
      <div className="mb-6 flex items-center gap-4">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-3xl"><Art image={category.image} emoji={category.emoji} name={category.name} /></div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{category.name}</h1>
          {category.description && <p className="mt-1 max-w-2xl text-sm muted whitespace-pre-line">{category.description}</p>}
        </div>
      </div>
      {subcategories.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {subcategories.map((s) => (
            <Link key={s.id} to={`/c/${s.id}`} className="btn-ghost rounded-full px-4 py-2">
              {s.emoji && <span>{s.emoji}</span>} {s.name}
            </Link>
          ))}
        </div>
      )}
      {items.length ? <TileGrid tiles={items} /> : !subcategories.length && <p className="muted">{t('home_empty')}</p>}
    </div>
  );
}
