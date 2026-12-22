import type { ReactNode } from 'react';
import { cn } from '../cn';

/** Every screen has loading, empty, error and no-permission states (PRD 14). */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-surface-2', className)} />;
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center', className)}>
      {icon ? <div className="mb-1 text-muted [&_svg]:size-8">{icon}</div> : null}
      <p className="font-medium">{title}</p>
      {body ? <p className="max-w-sm text-sm text-muted">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, body, reference, action }: { title: ReactNode; body?: ReactNode; reference?: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-lg border border-danger/30 bg-danger-soft px-6 py-8 text-center">
      <p className="font-medium text-danger">{title}</p>
      {body ? <p className="max-w-sm text-sm text-muted">{body}</p> : null}
      {reference ? <p className="font-mono text-xs text-muted">{reference}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
