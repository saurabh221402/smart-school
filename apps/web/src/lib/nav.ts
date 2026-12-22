import { Building2, Home, Inbox, ScrollText, Settings, type LucideIcon } from 'lucide-react';
import type { ShellContext } from './types';

export interface NavItem {
  key: 'home' | 'inbox' | 'settings' | 'audit';
  href: string;
  icon: LucideIcon;
  /** Shown when the membership has any of these permissions. */
  anyPermission: string[];
  module?: string;
  /** Bottom tab on phones (max 4 incl. More). */
  primary?: boolean;
}

/**
 * Menus are generated from permissions and enabled modules (PRD 14). Home and Inbox are
 * always the first two destinations. Modules add their entries as they ship.
 */
export const NAV: NavItem[] = [
  { key: 'home', href: '/home', icon: Home, anyPermission: ['dashboard.view'], primary: true },
  { key: 'inbox', href: '/inbox', icon: Inbox, anyPermission: ['dashboard.view'], primary: true },
  { key: 'settings', href: '/settings', icon: Settings, anyPermission: ['branch.settings.manage', 'org.settings.manage'] },
  { key: 'audit', href: '/audit', icon: ScrollText, anyPermission: ['audit.view'] },
];

export const SCHOOL_SETUP_ICON = Building2;

export function visibleNav(ctx: ShellContext | undefined): NavItem[] {
  if (!ctx) return NAV.filter((n) => n.key === 'home' || n.key === 'inbox');
  return NAV.filter(
    (n) =>
      n.anyPermission.some((p) => p in ctx.permissions) &&
      (!n.module || (ctx.entitlements.includes(n.module) && !ctx.disabledModules.includes(n.module))),
  );
}

export const can = (ctx: ShellContext | undefined, permission: string) => !!ctx && permission in ctx.permissions;
