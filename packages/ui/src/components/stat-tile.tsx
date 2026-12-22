import type { ReactNode } from 'react';
import { cn } from '../cn';

export type Tone = 'neutral' | 'good' | 'warn' | 'bad';

const toneClass: Record<Tone, string> = {
  neutral: 'text-muted',
  good: 'text-success',
  warn: 'text-warning',
  bad: 'text-danger',
};

export interface StatTileProps {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
  href?: string;
  loading?: boolean;
  /** Renders as a link: every number drills down to the list behind it (FR-DSH-07). */
  LinkComponent?: (p: { href: string; className: string; children: ReactNode }) => ReactNode;
}

export function StatTile({ label, value, sub, tone = 'neutral', icon, href, loading, LinkComponent }: StatTileProps) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="truncate">{label}</span>
        {icon ? <span className="text-muted [&_svg]:size-4">{icon}</span> : null}
      </div>
      {loading ? (
        <div className="mt-3 h-8 w-24 animate-pulse rounded bg-surface-2" />
      ) : (
        <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">{value}</div>
      )}
      {sub ? <div className={cn('mt-1 text-xs font-medium', toneClass[tone])}>{sub}</div> : null}
    </>
  );
  const className = 'block rounded-lg border border-border bg-surface p-4 transition-colors duration-150 hover:border-brand/40';
  if (href && LinkComponent) return <LinkComponent href={href} className={className}>{body}</LinkComponent>;
  return <div className={className}>{body}</div>;
}
