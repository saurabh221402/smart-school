import { BookOpen, FileSpreadsheet, GraduationCap, Home, Inbox, ListChecks, ScrollText, Settings, Users, type LucideIcon } from 'lucide-react';
import type { ShellContext } from './types';

export interface NavItem {
  key: 'home' | 'inbox' | 'students' | 'staff' | 'academics' | 'imports' | 'setup' | 'settings' | 'audit';
  href: string;
  icon: LucideIcon;
  /** Shown when the membership has any of these permissions. */
  anyPermission: string[];
  module?: string;
  /** Bottom tab on phones (Home, Inbox, then the role's main module). */
  primary?: boolean;
  /** Only for these base roles (e.g. setup wizard for admins). */
  roles?: string[];
}

/**
 * Menus are generated from permissions and enabled modules (PRD 14). Home and Inbox are
 * always the first two destinations. Modules add their entries as they ship.
 */
export const NAV: NavItem[] = [
  { key: 'home', href: '/home', icon: Home, anyPermission: ['dashboard.view'], primary: true },
  { key: 'inbox', href: '/inbox', icon: Inbox, anyPermission: ['dashboard.view'], primary: true },
  { key: 'students', href: '/students', icon: GraduationCap, anyPermission: ['students.view'], primary: true },
  { key: 'staff', href: '/staff', icon: Users, anyPermission: ['staff.view'] },
  { key: 'academics', href: '/academics', icon: BookOpen, anyPermission: ['academics.manage'] },
  { key: 'imports', href: '/imports', icon: FileSpreadsheet, anyPermission: ['students.manage'] },
  { key: 'setup', href: '/setup', icon: ListChecks, anyPermission: ['branch.settings.manage'] },
  { key: 'settings', href: '/settings', icon: Settings, anyPermission: ['branch.settings.manage', 'org.settings.manage'] },
  { key: 'audit', href: '/audit', icon: ScrollText, anyPermission: ['audit.view'] },
];

export function visibleNav(ctx: ShellContext | undefined): NavItem[] {
  if (!ctx) return NAV.filter((n) => n.key === 'home' || n.key === 'inbox');
  return NAV.filter(
    (n) =>
      n.anyPermission.some((p) => p in ctx.permissions) &&
      (!n.roles || n.roles.includes(ctx.role)) &&
      (!n.module || (ctx.entitlements.includes(n.module) && !ctx.disabledModules.includes(n.module))),
  );
}

export const can = (ctx: ShellContext | undefined, permission: string) => !!ctx && permission in ctx.permissions;
export const scopeOf = (ctx: ShellContext | undefined, permission: string) => ctx?.permissions[permission];
