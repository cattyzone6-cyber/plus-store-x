import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { ErrorBox, Skeleton } from '../components/ui';

export type PolicySlug = 'privacy' | 'terms' | 'refund';
export const POLICY_PAGES: PolicySlug[] = ['terms', 'privacy', 'refund'];

/** @handles become Telegram links; everything else stays plain text (the text is never HTML). */
function inline(text: string): ReactNode {
  return text.split(/(@[A-Za-z][A-Za-z0-9_]{3,31})/g).map((part, i) =>
    i % 2 ? <a key={i} href={`https://t.me/${part.slice(1)}`} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline" dir="ltr">{part}</a>
      : <Fragment key={i}>{part}</Fragment>);
}

/** "## heading", "- item" and blank-line paragraphs (src/web/policies.ts). */
function Body({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.split('\n').filter((l) => l.trim()));
  const out: ReactNode[] = [];
  blocks.forEach((lines, bi) => {
    let list: string[] = [];
    const flush = (k: string) => {
      if (list.length) out.push(<ul key={k} className="list-disc space-y-1.5 ps-5 marker:text-accent">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
      list = [];
    };
    lines.forEach((line, li) => {
      const l = line.trim();
      if (l.startsWith('## ')) {
        flush(`${bi}-${li}-u`);
        out.push(<h2 key={`${bi}-${li}`} className="pt-3 font-display text-xl font-semibold text-ink">{inline(l.slice(3))}</h2>);
      } else if (/^[-•*]\s/.test(l)) list.push(l.replace(/^[-•*]\s+/, ''));
      else {
        flush(`${bi}-${li}-u`);
        out.push(<p key={`${bi}-${li}`}>{inline(l)}</p>);
      }
    });
    flush(`${bi}-end`);
  });
  return <div className="space-y-4 text-[15px] leading-relaxed text-muted">{out}</div>;
}

export function PolicyPage({ slug }: { slug: PolicySlug }) {
  const { t, lang } = useBoot();
  const q = useQuery({ queryKey: ['page', slug, lang], queryFn: () => api<{ title: string; body: string }>(`/pages/${slug}`) });
  if (q.error) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  return (
    <article className="mx-auto max-w-2xl">
      {q.data ? (
        <>
          <h1 className="text-3xl font-bold sm:text-4xl">{q.data.title}</h1>
          <div className="mt-6"><Body text={q.data.body} /></div>
        </>
      ) : (
        <div className="space-y-3"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-4/6" /></div>
      )}
      <nav className="mt-10 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-5 text-sm">
        {POLICY_PAGES.filter((p) => p !== slug).map((p) => <Link key={p} to={`/${p}`} className="font-semibold text-accent hover:underline">{t(`page_${p}`)}</Link>)}
      </nav>
    </article>
  );
}
