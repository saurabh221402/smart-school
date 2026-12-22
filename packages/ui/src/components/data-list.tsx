import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Hide on phones; data still shows in the card layout. */
  className?: string;
  align?: 'left' | 'right';
}

/** Table on tablet/desktop, stacked cards on phones (PRD 14: tables collapse to cards). */
export function DataList<T>({ rows, columns, rowKey, onRowClick, empty, card }: { rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string; onRowClick?: (r: T) => void; empty?: ReactNode; /** Custom compact card for phones. */ card?: (r: T) => ReactNode }) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-border bg-surface md:block">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-left text-xs font-medium uppercase tracking-wide text-muted">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn('px-4 py-2.5', c.align === 'right' && 'text-right', c.className)}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cn('border-t border-border', onRowClick && 'cursor-pointer hover:bg-surface-2')}>
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-4 py-3', c.align === 'right' && 'text-right tabular-nums', c.className)}>{c.cell(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-2 md:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)}>
            <div
              role={onRowClick ? 'button' : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              onKeyDown={onRowClick ? (e) => (e.key === 'Enter' ? onRowClick(r) : undefined) : undefined}
              className="grid gap-1.5 rounded-lg border border-border bg-surface p-3 text-sm"
            >
              {card
                ? card(r)
                : columns.map((c) => (
                    <div key={c.key} className="flex items-baseline justify-between gap-3">
                      <span className="text-xs text-muted">{c.header}</span>
                      <span className="text-right font-medium">{c.cell(r)}</span>
                    </div>
                  ))}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
