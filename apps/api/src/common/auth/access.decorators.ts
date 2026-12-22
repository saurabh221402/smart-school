import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiSecurity } from '@nestjs/swagger';
import { MEMBERSHIP_HEADER, type PermissionKey, type PlatformPermission, type Scope } from '@smartschool/contracts';

export const ACCESS_KEY = 'smartschool:access';

export type RouteAccess =
  | { kind: 'public' }
  | { kind: 'user' }
  | { kind: 'platform'; permission: PlatformPermission }
  | { kind: 'permission'; permission: PermissionKey; minScope?: Scope };

/** No authentication (login, webhooks, public website). Use sparingly. */
export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies RouteAccess);

/** Signed in, no school membership needed (profile, membership list). */
export const UserScoped = () =>
  applyDecorators(SetMetadata(ACCESS_KEY, { kind: 'user' } satisfies RouteAccess), ApiBearerAuth());

/** Signed in platform admin (smartSchool staff console). */
export const PlatformOnly = (permission: PlatformPermission) =>
  applyDecorators(SetMetadata(ACCESS_KEY, { kind: 'platform', permission } satisfies RouteAccess), ApiBearerAuth());

/**
 * The declarative permission check required on every tenant route (PRD 10.3 #2).
 * `minScope` rejects memberships whose scope for the permission is narrower.
 */
export const RequirePermission = (permission: PermissionKey, minScope?: Scope) =>
  applyDecorators(
    SetMetadata(ACCESS_KEY, { kind: 'permission', permission, minScope } satisfies RouteAccess),
    ApiBearerAuth(),
    ApiHeader({ name: MEMBERSHIP_HEADER, required: true, description: 'Active membership id' }),
    ApiSecurity('membership'),
  );
