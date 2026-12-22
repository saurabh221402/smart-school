'use client';
import { DropdownMenu as R } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../cn';

export const Menu = R.Root;
export const MenuTrigger = R.Trigger;

export function MenuContent({ children, align = 'end', className }: { children: ReactNode; align?: 'start' | 'end'; className?: string }) {
  return (
    <R.Portal>
      <R.Content align={align} sideOffset={6} className={cn('z-50 min-w-52 rounded-lg border border-border bg-surface p-1 shadow-lg', className)}>
        {children}
      </R.Content>
    </R.Portal>
  );
}

export function MenuItem({ children, onSelect, className, danger }: { children: ReactNode; onSelect?: () => void; className?: string; danger?: boolean }) {
  return (
    <R.Item
      onSelect={onSelect}
      className={cn('flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2 [&_svg]:size-4 [&_svg]:text-muted', danger && 'text-danger', className)}
    >
      {children}
    </R.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <R.Label className="px-2.5 py-1.5 text-xs font-medium text-muted">{children}</R.Label>;
}

export function MenuSeparator() {
  return <R.Separator className="my-1 h-px bg-border" />;
}
