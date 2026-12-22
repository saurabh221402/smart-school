import type { SettingLayers } from '@smartschool/contracts';
import type { Tx } from '../context';

/** Settings layers (platform → organization → branch) for resolveSetting (FR-TEN-06). */
export async function settingLayers(tx: Tx, organizationId: string, branchId: string | null): Promise<SettingLayers> {
  const rows = await tx.setting.findMany({
    where: {
      OR: [
        { scope: 'platform', organizationId: null },
        { scope: 'organization', organizationId, branchId: null },
        ...(branchId ? [{ scope: 'branch' as const, organizationId, branchId }] : []),
      ],
    },
  });
  const layers: Required<SettingLayers> = { platform: {}, organization: {}, branch: {} };
  for (const r of rows) layers[r.scope][r.key] = r.value;
  return layers;
}
