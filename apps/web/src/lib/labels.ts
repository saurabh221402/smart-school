import { useTranslations } from 'next-intl';

const SYSTEM_ROLES = ['platform_admin', 'owner', 'principal', 'branch_admin', 'accountant', 'teacher', 'staff', 'parent', 'student'] as const;
type SystemRole = (typeof SYSTEM_ROLES)[number];
const isSystemRole = (r: string): r is SystemRole => (SYSTEM_ROLES as readonly string[]).includes(r);

/** Translated role name; custom roles fall back to their own name. */
export function useRoleLabel(): (role: string) => string {
  const t = useTranslations('roles');
  return (role) => (isSystemRole(role) ? t(role) : role);
}
