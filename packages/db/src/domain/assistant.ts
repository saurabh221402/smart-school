import { resolveSetting } from '@smartschool/contracts';
import type { Tx } from '../context';
import { settingLayers } from './settings';

/**
 * FR-AI-04: a WhatsApp message from a registered guardian's number becomes a `parent.question`
 * outbox event in that school, when the school has the AI module and the assistant switched on.
 * Identity is the registered mobile itself (Meta delivers the sender's number). Unknown numbers are
 * ignored. Runs in platform context (the number may belong to any school). Returns the schools routed to.
 */
export async function routeParentQuestion(tx: Tx, from: string, text: string): Promise<string[]> {
  const digits = from.replace(/\D/g, '');
  const mobile = `+${digits.length === 10 ? `91${digits}` : digits}`;
  const guardians = await tx.guardian.findMany({ where: { mobile }, select: { id: true, organizationId: true, students: { select: { student: { select: { id: true, branchId: true, status: true } } } } } });
  const routed: string[] = [];
  for (const g of guardians) {
    const kids = g.students.map((c) => c.student).filter((s) => s.status === 'active');
    if (!kids.length || routed.includes(g.organizationId)) continue;
    const branchId = kids[0]!.branchId;
    const org = await tx.organization.findUnique({ where: { id: g.organizationId }, select: { planKey: true, archivedAt: true } });
    if (!org || org.archivedAt) continue;
    const plan = await tx.plan.findUnique({ where: { key: org.planKey }, select: { entitlements: true } });
    const sw = await tx.branchModule.findUnique({ where: { branchId_moduleKey: { branchId, moduleKey: 'ai' } } });
    const entitled = sw ? sw.enabled && (sw.source === 'addon' || (Array.isArray(plan?.entitlements) && (plan.entitlements as string[]).includes('ai'))) : Array.isArray(plan?.entitlements) && (plan.entitlements as string[]).includes('ai');
    if (!entitled) continue;
    if (!(resolveSetting('ai.whatsappAssistant', await settingLayers(tx, g.organizationId, branchId)) as boolean)) continue;
    await tx.outbox.create({ data: { organizationId: g.organizationId, branchId, eventType: 'parent.question', payload: { mobile, text: text.slice(0, 500), guardianId: g.id } } });
    routed.push(g.organizationId);
  }
  return routed;
}
