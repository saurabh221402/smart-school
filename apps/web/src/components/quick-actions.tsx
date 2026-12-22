'use client';

import { Menu, MenuContent, MenuItem, MenuTrigger } from '@smartschool/ui';
import { AlertTriangle, CalendarPlus, ClipboardCheck, CreditCard, Megaphone, Plus, UserPlus, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { can } from '@/lib/nav';
import { useShellContext } from '@/lib/use-context';

/** FR-DSH-03: the role's most common actions, one tap from any screen. */
export function QuickActions() {
  const t = useTranslations();
  const router = useRouter();
  const ctx = useShellContext();
  const c = ctx.data;
  if (!c) return null;
  const actions = [
    can(c, 'attendance.mark') && { key: 'markAttendance', icon: ClipboardCheck, href: '/attendance' },
    can(c, 'fees.collect') && { key: 'collectFee', icon: Wallet, href: '/fees' },
    can(c, 'students.manage') && c.branchId && { key: 'admitStudent', icon: UserPlus, href: '/students/new' },
    can(c, 'notices.send') && { key: 'sendNotice', icon: Megaphone, href: '/notices' },
    can(c, 'fees.pay_online') && { key: 'payFees', icon: CreditCard, href: '/pay' },
    can(c, 'leave.student.apply') && { key: 'applyLeave', icon: CalendarPlus, href: '/students' },
    ['owner', 'principal'].includes(c.role) && can(c, 'notices.send') && { key: 'emergency', icon: AlertTriangle, href: '/notices' },
  ].filter(Boolean) as Array<{ key: string; icon: typeof Plus; href: string }>;
  if (actions.length === 0) return null;
  return (
    <div className="fixed bottom-20 right-4 z-40 md:bottom-6 md:right-6 print:hidden">
      <Menu>
        <MenuTrigger aria-label={t('common.quickActions')} className="grid size-14 place-items-center rounded-full bg-brand text-brand-foreground shadow-lg transition-transform hover:scale-105">
          <Plus className="size-6" />
        </MenuTrigger>
        <MenuContent className="mb-2 w-60">
          {actions.map((a) => (
            <MenuItem key={a.key} onSelect={() => router.push(a.href)}>
              <a.icon />
              {t(`quickActions.${a.key as 'collectFee'}`)}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}
