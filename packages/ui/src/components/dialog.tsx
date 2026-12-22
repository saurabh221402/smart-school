'use client';
import { X } from 'lucide-react';
import { Dialog as R } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/** Bottom sheet on phones, centered dialog on larger screens. */
export function Dialog({ open, onOpenChange, title, description, closeLabel, children, footer, className }: DialogProps) {
  return (
    <R.Root open={open} onOpenChange={onOpenChange}>
      <R.Portal>
        <R.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <R.Content
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl',
            'sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg',
            className,
          )}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <R.Title className="text-lg font-semibold">{title}</R.Title>
              {description ? <R.Description className="mt-1 text-sm text-muted">{description}</R.Description> : <R.Description className="sr-only">{title}</R.Description>}
            </div>
            <R.Close aria-label={closeLabel} className="rounded-md p-1 text-muted hover:bg-surface-2">
              <X className="size-5" />
            </R.Close>
          </div>
          {children}
          {footer ? <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{footer}</div> : null}
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
