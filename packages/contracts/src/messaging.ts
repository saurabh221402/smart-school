/**
 * Message template registry (FR-COM-02, FR-COM-08). Text comes from i18n `messages.<key>` in the
 * recipient's language. `category` drives WhatsApp pricing; `critical` messages still go out at
 * zero credits (billed as overage) and ignore quiet hours.
 */
export const MESSAGE_TEMPLATES = {
  otp: { category: 'authentication', critical: true, quietHours: false },
  absence_alert: { category: 'utility', critical: false, quietHours: false },
  absence_correction: { category: 'utility', critical: false, quietHours: false },
  attendance_not_marked: { category: 'utility', critical: false, quietHours: true },
  leave_approved: { category: 'utility', critical: false, quietHours: true },
  leave_rejected: { category: 'utility', critical: false, quietHours: true },
  notice: { category: 'utility', critical: false, quietHours: true },
  emergency: { category: 'utility', critical: true, quietHours: false },
  staff_invite: { category: 'utility', critical: false, quietHours: true },
  parent_welcome: { category: 'utility', critical: false, quietHours: true },
  low_credits: { category: 'utility', critical: true, quietHours: true },
  payment_receipt: { category: 'utility', critical: true, quietHours: false },
  fee_reminder: { category: 'utility', critical: false, quietHours: true },
  enquiry_ack: { category: 'utility', critical: false, quietHours: true },
  results_published: { category: 'utility', critical: false, quietHours: true },
  exam_schedule: { category: 'utility', critical: false, quietHours: true },
  homework_digest: { category: 'utility', critical: false, quietHours: true },
  substitute_assigned: { category: 'utility', critical: false, quietHours: false },
  staff_leave_decision: { category: 'utility', critical: false, quietHours: true },
  trial_reminder: { category: 'utility', critical: true, quietHours: true },
  subscription_invoice: { category: 'utility', critical: true, quietHours: true },
  breach_notice: { category: 'utility', critical: true, quietHours: false },
  chat_message: { category: 'utility', critical: false, quietHours: true },
  ticket_update: { category: 'utility', critical: false, quietHours: true },
  ticket_escalated: { category: 'utility', critical: false, quietHours: true },
  certificate_ready: { category: 'utility', critical: false, quietHours: true },
  daily_digest: { category: 'utility', critical: false, quietHours: false },
  bus_near: { category: 'utility', critical: false, quietHours: false },
  bus_boarded: { category: 'utility', critical: false, quietHours: false },
  bus_dropped: { category: 'utility', critical: false, quietHours: false },
  payslip_ready: { category: 'utility', critical: false, quietHours: true },
  library_overdue: { category: 'utility', critical: false, quietHours: true },
  application_received: { category: 'utility', critical: false, quietHours: false },
  admission_campaign: { category: 'marketing', critical: false, quietHours: true },
} as const satisfies Record<string, { category: 'utility' | 'marketing' | 'authentication'; critical: boolean; quietHours: boolean }>;

export type TemplateKey = keyof typeof MESSAGE_TEMPLATES;

/** Credit cost per message (FR-COM-03, ASSUMPTION in PRD): WhatsApp utility 1, marketing 8, SMS 1 per 160 chars. */
export function creditCost(channel: 'whatsapp' | 'sms' | 'email' | 'in_app', category: string, textLength = 0): number {
  if (channel === 'in_app' || channel === 'email') return 0;
  if (channel === 'sms') return Math.max(1, Math.ceil(textLength / 160));
  return category === 'marketing' ? 8 : 1;
}
