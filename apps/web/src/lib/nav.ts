import { Award, Banknote, NotebookPen, Sparkles, FileCode2, KanbanSquare, Library, Bus, FileText, Route, ChartNoAxesCombined, IdCard, LifeBuoy, MessagesSquare, Receipt, UserRoundCheck, BookOpen, BookOpenCheck, CalendarClock, ClipboardList, PenLine, CalendarDays, CreditCard, Globe, UserPlus, Wallet, ClipboardCheck, FileSpreadsheet, GraduationCap, Home, Inbox, ListChecks, Megaphone, ScrollText, Settings, Users, type LucideIcon } from 'lucide-react';
import type { ShellContext } from './types';

export interface NavItem {
  key: 'home' | 'inbox' | 'attendance' | 'exams' | 'marks' | 'results' | 'timetable' | 'homework' | 'staffDesk' | 'bus' | 'transport' | 'payroll' | 'payslips' | 'library' | 'admissions' | 'tally' | 'ask' | 'papers' | 'analytics' | 'billing' | 'chat' | 'complaints' | 'idCards' | 'fees' | 'payFees' | 'students' | 'website' | 'enquiries' | 'notices' | 'calendar' | 'staff' | 'academics' | 'imports' | 'setup' | 'settings' | 'audit';
  href: string;
  icon: LucideIcon;
  /** Shown when the membership has any of these permissions. */
  anyPermission: string[];
  module?: string;
  /** Third bottom tab on phones for these roles (Home and Inbox are always first). */
  primaryFor?: string[];
}

/**
 * Menus are generated from permissions and enabled modules (PRD 14). Home and Inbox are
 * always the first two destinations; the third is the role's main module.
 */
export const NAV: NavItem[] = [
  { key: 'home', href: '/home', icon: Home, anyPermission: ['dashboard.view'] },
  { key: 'inbox', href: '/inbox', icon: Inbox, anyPermission: ['dashboard.view'] },
  { key: 'ask', href: '/ask', icon: Sparkles, anyPermission: ['ai.ask'], module: 'ai' },
  { key: 'analytics', href: '/analytics', icon: ChartNoAxesCombined, anyPermission: ['reports.view'] },
  { key: 'attendance', href: '/attendance', icon: ClipboardCheck, anyPermission: ['attendance.mark', 'reports.view'], module: 'attendance', primaryFor: ['teacher'] },
  { key: 'timetable', href: '/timetable', icon: CalendarClock, anyPermission: ['timetable.manage', 'homework.manage', 'homework.view'], module: 'timetable' },
  { key: 'papers', href: '/papers', icon: NotebookPen, anyPermission: ['ai.papers'], module: 'ai' },
  { key: 'homework', href: '/homework', icon: BookOpenCheck, anyPermission: ['homework.manage', 'homework.view'], module: 'homework' },
  { key: 'marks', href: '/marks', icon: PenLine, anyPermission: ['marks.enter'], module: 'exams' },
  { key: 'results', href: '/results', icon: Award, anyPermission: ['results.view'], module: 'exams' },
  { key: 'exams', href: '/exams', icon: ClipboardList, anyPermission: ['exams.configure'], module: 'exams' },
  { key: 'fees', href: '/fees', icon: Wallet, anyPermission: ['fees.collect', 'fees.configure'], module: 'fees', primaryFor: ['accountant'] },
  { key: 'tally', href: '/tally', icon: FileCode2, anyPermission: ['tally.export'], module: 'tally' },
  { key: 'payFees', href: '/pay', icon: CreditCard, anyPermission: ['fees.pay_online'], module: 'fees' },
  { key: 'students', href: '/students', icon: GraduationCap, anyPermission: ['students.view'], primaryFor: ['owner', 'principal', 'branch_admin', 'parent', 'student'] },
  { key: 'notices', href: '/notices', icon: Megaphone, anyPermission: ['notices.view'], module: 'communication', primaryFor: ['staff'] },
  { key: 'chat', href: '/chat', icon: MessagesSquare, anyPermission: ['messages.parent_teacher'], module: 'communication' },
  { key: 'complaints', href: '/complaints', icon: LifeBuoy, anyPermission: ['complaints.raise', 'complaints.manage'], module: 'communication' },
  { key: 'calendar', href: '/calendar', icon: CalendarDays, anyPermission: ['dashboard.view'] },
  { key: 'admissions', href: '/admissions', icon: KanbanSquare, anyPermission: ['admissions_crm.manage'], module: 'admissions_crm' },
  { key: 'enquiries', href: '/enquiries', icon: UserPlus, anyPermission: ['website.manage'], module: 'website' },
  { key: 'website', href: '/website', icon: Globe, anyPermission: ['website.manage'], module: 'website' },
  { key: 'bus', href: '/bus', icon: Bus, anyPermission: ['transport.operate'], module: 'transport' },
  { key: 'transport', href: '/transport', icon: Route, anyPermission: ['transport.manage'], module: 'transport' },
  { key: 'library', href: '/library', icon: Library, anyPermission: ['library.manage'], module: 'library' },
  { key: 'payroll', href: '/payroll', icon: Banknote, anyPermission: ['payroll.manage'], module: 'payroll' },
  { key: 'payslips', href: '/payslips', icon: FileText, anyPermission: ['payslips.view'], module: 'payroll' },
  { key: 'staffDesk', href: '/staff-desk', icon: UserRoundCheck, anyPermission: ['staff.checkin', 'staff.manage', 'leave.staff.approve'] },
  { key: 'staff', href: '/staff', icon: Users, anyPermission: ['staff.view'] },
  { key: 'academics', href: '/academics', icon: BookOpen, anyPermission: ['academics.manage'] },
  { key: 'idCards', href: '/id-cards', icon: IdCard, anyPermission: ['students.manage'] },
  { key: 'imports', href: '/imports', icon: FileSpreadsheet, anyPermission: ['students.manage'] },
  { key: 'setup', href: '/setup', icon: ListChecks, anyPermission: ['branch.settings.manage'] },
  { key: 'settings', href: '/settings', icon: Settings, anyPermission: ['branch.settings.manage', 'org.settings.manage'] },
  { key: 'billing', href: '/billing', icon: Receipt, anyPermission: ['billing.manage'] },
  { key: 'audit', href: '/audit', icon: ScrollText, anyPermission: ['audit.view'] },
];

export function visibleNav(ctx: ShellContext | undefined): NavItem[] {
  if (!ctx) return NAV.filter((n) => n.key === 'home' || n.key === 'inbox');
  return NAV.filter(
    (n) =>
      n.anyPermission.some((p) => p in ctx.permissions) &&
      (!n.module || (ctx.entitlements.includes(n.module) && !ctx.disabledModules.includes(n.module))),
  );
}

/** Home, Inbox and the role's main module for the phone tab bar. */
export function primaryNav(ctx: ShellContext | undefined, items: NavItem[]): NavItem[] {
  const main = items.find((n) => ctx && n.primaryFor?.includes(ctx.role));
  return items.filter((n) => n.key === 'home' || n.key === 'inbox' || n === main);
}

export const can = (ctx: ShellContext | undefined, permission: string) => !!ctx && permission in ctx.permissions;
/** An AI feature is shown when the person holds its permission and the branch has the AI add-on switched on. */
export const aiOn = (ctx: ShellContext | undefined, permission: string) => can(ctx, permission) && !!ctx?.entitlements.includes('ai') && !ctx.disabledModules.includes('ai');
export const scopeOf = (ctx: ShellContext | undefined, permission: string) => ctx?.permissions[permission];
