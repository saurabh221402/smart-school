'use client';

import { Dialog as R } from 'radix-ui';
import { GraduationCap, Search, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { visibleNav } from '@/lib/nav';
import { useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface SearchResult {
  students: Array<{ id: string; name: string; admissionNo: string; className: string | null; sectionName: string | null }>;
  staff: Array<{ id: string; name: string; employeeCode: string; designation: string | null }>;
}

/** Ctrl/Cmd+K: jump to any student, staff member or screen (PRD 14). */
export function CommandPalette() {
  const t = useTranslations();
  const router = useRouter();
  const ctx = useShellContext();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const deferred = useDeferredValue(q.trim());
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('ss:open-palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('ss:open-palette', onOpen);
    };
  }, []);

  const results = useScopedQuery<SearchResult>(['search', deferred], deferred.length >= 2 ? `/search?q=${encodeURIComponent(deferred)}` : null, { staleTime: 10_000 });
  const screens = useMemo(
    () => visibleNav(ctx.data).filter((n) => !deferred || t(`nav.${n.key}`).toLowerCase().includes(deferred.toLowerCase())),
    [ctx.data, deferred, t],
  );
  const items = [
    ...(results.data?.students ?? []).map((s) => ({ key: `s-${s.id}`, href: `/students/${s.id}`, icon: GraduationCap, label: s.name, sub: [s.admissionNo, s.className && `${s.className}-${s.sectionName}`].filter(Boolean).join(' · ') })),
    ...(results.data?.staff ?? []).map((s) => ({ key: `t-${s.id}`, href: `/staff/${s.id}`, icon: Users, label: s.name, sub: [s.employeeCode, s.designation].filter(Boolean).join(' · ') })),
    ...screens.map((n) => ({ key: `n-${n.key}`, href: n.href, icon: n.icon, label: t(`nav.${n.key}`), sub: '' })),
  ];

  const go = (href: string) => {
    setOpen(false);
    setQ('');
    router.push(href);
  };

  return (
    <R.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(''); }}>
      <R.Portal>
        <R.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <R.Content className="fixed left-1/2 top-[12vh] z-50 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
          <R.Title className="sr-only">{t('common.search')}</R.Title>
          <R.Description className="sr-only">{t('common.searchPlaceholder')}</R.Description>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="size-4 text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                if (e.key === 'Enter' && items[active]) go(items[active].href);
              }}
              placeholder={t('common.searchPlaceholder')}
              aria-label={t('common.search')}
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
            />
          </div>
          <ul role="listbox" className="max-h-[50vh] overflow-y-auto p-1">
            {items.length === 0 ? <li className="px-3 py-6 text-center text-sm text-muted">{t('states.emptyTitle')}</li> : null}
            {items.map((it, i) => (
              <li key={it.key} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(it.href)}
                  className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm ${i === active ? 'bg-surface-2' : ''}`}
                >
                  <it.icon className="size-4 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{it.label}</span>
                    {it.sub ? <span className="block truncate text-xs text-muted">{it.sub}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
