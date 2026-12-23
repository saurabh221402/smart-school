import { z } from 'zod';
import { LANGUAGES } from './languages.generated';
import { zTallySettings } from './tally';

/**
 * Settings framework (FR-TEN-06). Each setting declares a Zod schema, a default, the scopes
 * where it may be overridden, a UI control and i18n keys for label and plain-language help.
 * Resolution: branch overrides organization, which overrides platform, which overrides default.
 * Adding a setting is a code change here only; values live in the `settings` table (jsonb).
 */
export type SettingScope = 'platform' | 'organization' | 'branch';
export type SettingControl = 'toggle' | 'number' | 'time' | 'select' | 'multiselect' | 'text' | 'json';

export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  key: string;
  group: 'general' | 'attendance' | 'fees' | 'communication' | 'academics' | 'students' | 'security';
  schema: S;
  default: z.infer<S>;
  scopes: readonly SettingScope[];
  control: SettingControl;
  options?: readonly string[];
  /** i18n key prefix: `settings.<key>.label` and `settings.<key>.help` */
  i18nKey: string;
  /** Internal state stored through the framework but not shown on the settings screen. */
  internal?: boolean;
}

const def = <S extends z.ZodType>(d: SettingDefinition<S>): SettingDefinition<S> => d;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

export const SETTINGS = {
  'general.language.default': def({
    key: 'general.language.default',
    group: 'general',
    schema: z.enum(LANGUAGES),
    default: 'en',
    scopes: ['platform', 'organization', 'branch'],
    control: 'select',
    options: LANGUAGES,
    i18nKey: 'settings.generalLanguageDefault',
  }),
  'general.document.languages': def({
    key: 'general.document.languages',
    group: 'general',
    schema: z.array(z.enum(LANGUAGES)).min(1),
    default: ['en'],
    scopes: ['organization', 'branch'],
    control: 'multiselect',
    options: LANGUAGES,
    i18nKey: 'settings.generalDocumentLanguages',
  }),
  'attendance.mode': def({
    key: 'attendance.mode',
    group: 'attendance',
    schema: z.enum(['daily', 'twice_daily', 'period_wise']),
    default: 'daily',
    scopes: ['organization', 'branch'],
    control: 'select',
    options: ['daily', 'twice_daily', 'period_wise'],
    i18nKey: 'settings.attendanceMode',
  }),
  /** FR-ATT-00: the mode applies from this date; earlier records are never rewritten. */
  'attendance.modeFrom': def({
    key: 'attendance.modeFrom',
    group: 'attendance',
    schema: z.iso.date(),
    default: '2000-01-01',
    scopes: ['organization', 'branch'],
    control: 'text',
    i18nKey: 'settings.attendanceModeFrom',
  }),
  'attendance.periodPresentPct': def({
    key: 'attendance.periodPresentPct',
    group: 'attendance',
    schema: z.number().int().min(1).max(100),
    default: 50,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.attendancePeriodPresentPct',
  }),
  'attendance.weeklyOffDays': def({
    key: 'attendance.weeklyOffDays',
    group: 'attendance',
    schema: z.array(z.number().int().min(0).max(6)).max(3),
    default: [0],
    scopes: ['organization', 'branch'],
    control: 'multiselect',
    options: ['0', '1', '2', '3', '4', '5', '6'],
    i18nKey: 'settings.attendanceWeeklyOff',
  }),
  'attendance.notMarkedReminderAt': def({
    key: 'attendance.notMarkedReminderAt',
    group: 'attendance',
    schema: time,
    default: '10:30',
    scopes: ['organization', 'branch'],
    control: 'time',
    i18nKey: 'settings.attendanceNotMarkedReminderAt',
  }),
  'attendance.chronicAbsenteeThresholdPct': def({
    key: 'attendance.chronicAbsenteeThresholdPct',
    group: 'attendance',
    schema: z.number().int().min(1).max(100),
    default: 75,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.attendanceChronicThreshold',
  }),
  'attendance.correctionWindowMinutes': def({
    key: 'attendance.correctionWindowMinutes',
    group: 'attendance',
    schema: z.number().int().min(0).max(240),
    default: 15,
    scopes: ['platform', 'organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.attendanceCorrectionWindow',
  }),
  'platform.billing.company': def({
    key: 'platform.billing.company',
    group: 'general',
    schema: z.object({ legalName: z.string(), gstin: z.string(), address: z.string(), state: z.string(), sac: z.string(), email: z.string() }),
    default: { legalName: 'smartSchool Technologies Pvt Ltd', gstin: '', address: '', state: 'Delhi', sac: '998314', email: 'billing@smartschool.in' },
    scopes: ['platform'],
    control: 'json',
    i18nKey: 'settings.platformBillingCompany',
    internal: true,
  }),
  'platform.billing.trialCredits': def({
    key: 'platform.billing.trialCredits',
    group: 'general',
    schema: z.number().int().min(0).max(100_000),
    default: 500,
    scopes: ['platform'],
    control: 'number',
    i18nKey: 'settings.platformTrialCredits',
    internal: true,
  }),
  'communication.chatHours': def({
    key: 'communication.chatHours',
    group: 'communication',
    schema: z.object({ start: time, end: time }),
    default: { start: '08:00', end: '18:00' },
    scopes: ['organization', 'branch'],
    control: 'json',
    i18nKey: 'settings.communicationChatHours',
  }),
  'dashboard.digestAt': def({
    key: 'dashboard.digestAt',
    group: 'general',
    schema: time,
    default: '19:00',
    scopes: ['organization', 'branch'],
    control: 'time',
    i18nKey: 'settings.dashboardDigestAt',
  }),
  'staff.geofenceMeters': def({
    key: 'staff.geofenceMeters',
    group: 'attendance',
    schema: z.number().int().min(50).max(5000),
    default: 200,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.staffGeofenceMeters',
  }),
  'homework.digestAt': def({
    key: 'homework.digestAt',
    group: 'academics',
    schema: time,
    default: '18:00',
    scopes: ['organization', 'branch'],
    control: 'time',
    i18nKey: 'settings.homeworkDigestAt',
  }),
  'transport.whatsappAlerts': def({
    key: 'transport.whatsappAlerts',
    group: 'communication',
    schema: z.boolean(),
    default: false,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.transportWhatsappAlerts',
  }),
  'admissions.onlineApplications': def({
    key: 'admissions.onlineApplications',
    group: 'students',
    schema: z.boolean(),
    default: false,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.admissionsOnlineApplications',
  }),
  /** Whole rupees; 0 = no fee. */
  'admissions.registrationFee': def({
    key: 'admissions.registrationFee',
    group: 'students',
    schema: z.number().int().min(0).max(100_000),
    default: 0,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.admissionsRegistrationFee',
  }),
  /** FR-FEE-13 Tally ledger mapping; edited on the Tally page, not the settings screen. */
  'fees.tally': def({
    key: 'fees.tally',
    group: 'fees',
    schema: zTallySettings,
    default: zTallySettings.parse({}),
    scopes: ['branch'],
    control: 'json',
    i18nKey: 'settings.feesTally',
    internal: true,
  }),
  'library.loanDays': def({
    key: 'library.loanDays',
    group: 'academics',
    schema: z.number().int().min(1).max(90),
    default: 14,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.libraryLoanDays',
  }),
  /** Whole rupees per day late (converted to paise when charged). */
  'library.finePerDay': def({
    key: 'library.finePerDay',
    group: 'academics',
    schema: z.number().int().min(0).max(100),
    default: 1,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.libraryFinePerDay',
  }),
  'library.maxBooks': def({
    key: 'library.maxBooks',
    group: 'academics',
    schema: z.object({ student: z.number().int().min(1).max(20), staff: z.number().int().min(1).max(50) }),
    default: { student: 2, staff: 5 },
    scopes: ['organization', 'branch'],
    control: 'json',
    i18nKey: 'settings.libraryMaxBooks',
  }),
  'exams.holdResultsForDues': def({
    key: 'exams.holdResultsForDues',
    group: 'academics',
    schema: z.boolean(),
    default: false,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.examsHoldResultsForDues',
  }),
  /** M9: AI requests (questions, remark drafts, papers) per branch per day; WhatsApp assistant replies count too. */
  'ai.dailyLimit': def({
    key: 'ai.dailyLimit',
    group: 'general',
    schema: z.number().int().min(0).max(5000),
    default: 200,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.aiDailyLimit',
  }),
  'ai.whatsappAssistant': def({
    key: 'ai.whatsappAssistant',
    group: 'communication',
    schema: z.boolean(),
    default: false,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.aiWhatsappAssistant',
  }),
  'students.udiseMedium': def({
    key: 'students.udiseMedium',
    group: 'students',
    schema: z.string().trim().min(2).max(40),
    default: 'English',
    scopes: ['organization', 'branch'],
    control: 'text',
    i18nKey: 'settings.studentsUdiseMedium',
  }),
  'students.login.enabled': def({
    key: 'students.login.enabled',
    group: 'students',
    schema: z.boolean(),
    default: false,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.studentsLoginEnabled',
  }),
  'students.login.classes': def({
    key: 'students.login.classes',
    group: 'students',
    schema: z.array(z.string().max(20)).max(20),
    default: ['9', '10', '11', '12'],
    scopes: ['organization', 'branch'],
    control: 'multiselect',
    options: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    i18nKey: 'settings.studentsLoginClasses',
  }),
  'fees.reminder.daysBefore': def({
    key: 'fees.reminder.daysBefore',
    group: 'fees',
    schema: z.number().int().min(0).max(30),
    default: 3,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.feesReminderDaysBefore',
  }),
  'fees.reminder.repeatEveryDays': def({
    key: 'fees.reminder.repeatEveryDays',
    group: 'fees',
    schema: z.number().int().min(1).max(60),
    default: 7,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.feesReminderRepeat',
  }),
  'fees.concession.ownerApprovalAbovePaise': def({
    key: 'fees.concession.ownerApprovalAbovePaise',
    group: 'fees',
    schema: z.number().int().min(0),
    default: 2_500_000,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.feesConcessionOwnerApprovalAbove',
  }),
  'fees.chequeBounceChargePaise': def({
    key: 'fees.chequeBounceChargePaise',
    group: 'fees',
    schema: z.number().int().min(0).max(1_000_000),
    default: 50_000,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.feesChequeBounceCharge',
  }),
  'fees.dueDay': def({
    key: 'fees.dueDay',
    group: 'fees',
    schema: z.number().int().min(1).max(28),
    default: 10,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.feesDueDay',
  }),
  'fees.tc.requireDuesCleared': def({
    key: 'fees.tc.requireDuesCleared',
    group: 'fees',
    schema: z.boolean(),
    default: true,
    scopes: ['organization', 'branch'],
    control: 'toggle',
    i18nKey: 'settings.feesTcRequireDuesCleared',
  }),
  'communication.quietHours': def({
    key: 'communication.quietHours',
    group: 'communication',
    schema: z.object({ start: time, end: time }),
    default: { start: '21:00', end: '08:00' },
    scopes: ['platform', 'organization', 'branch'],
    control: 'json',
    i18nKey: 'settings.communicationQuietHours',
  }),
  'communication.smsFallbackAfterMinutes': def({
    key: 'communication.smsFallbackAfterMinutes',
    group: 'communication',
    schema: z.number().int().min(1).max(120),
    default: 10,
    scopes: ['platform', 'organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.communicationSmsFallback',
  }),
  'communication.lowCreditAlertPct': def({
    key: 'communication.lowCreditAlertPct',
    group: 'communication',
    schema: z.number().int().min(1).max(50),
    default: 10,
    scopes: ['platform', 'organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.communicationLowCredit',
  }),
  'students.admissionNoPattern': def({
    key: 'students.admissionNoPattern',
    group: 'students',
    schema: z.string().min(3).max(60).includes('{SEQ}'),
    default: '{BRANCH}/{YEAR}/{SEQ}',
    scopes: ['organization', 'branch'],
    control: 'text',
    i18nKey: 'settings.studentsAdmissionNoPattern',
  }),
  'students.loginEnabledClasses': def({
    key: 'students.loginEnabledClasses',
    group: 'students',
    schema: z.array(z.string()),
    default: [],
    scopes: ['branch'],
    control: 'multiselect',
    i18nKey: 'settings.studentsLoginEnabledClasses',
  }),
  'security.staffGeofenceMeters': def({
    key: 'security.staffGeofenceMeters',
    group: 'security',
    schema: z.number().int().min(50).max(5000),
    default: 200,
    scopes: ['organization', 'branch'],
    control: 'number',
    i18nKey: 'settings.securityStaffGeofence',
  }),
  'onboarding.skippedSteps': def({
    key: 'onboarding.skippedSteps',
    group: 'general',
    schema: z.array(z.string().max(40)).max(20),
    default: [],
    scopes: ['branch'],
    control: 'json',
    i18nKey: 'settings.onboardingSkipped',
    internal: true,
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export interface SettingLayers {
  platform?: Record<string, unknown>;
  organization?: Record<string, unknown>;
  branch?: Record<string, unknown>;
}

/**
 * Resolve a setting through the layers. Invalid stored values are skipped (never crash a
 * request because of bad config); the caller's audit/monitoring should flag them.
 */
export function resolveSetting<K extends SettingKey>(key: K, layers: SettingLayers): SettingValue<K> {
  const definition = SETTINGS[key];
  for (const layer of ['branch', 'organization', 'platform'] as const) {
    const scope = layer;
    if (!(definition.scopes as readonly string[]).includes(scope)) continue;
    const raw = layers[layer]?.[key];
    if (raw === undefined) continue;
    const parsed = definition.schema.safeParse(raw);
    if (parsed.success) return parsed.data as SettingValue<K>;
  }
  return definition.default as SettingValue<K>;
}

export function validateSetting(key: string, value: unknown, scope: SettingScope) {
  if (!(key in SETTINGS)) return { ok: false as const, reason: 'UNKNOWN_SETTING' };
  const definition = SETTINGS[key as SettingKey];
  if (!(definition.scopes as readonly string[]).includes(scope)) {
    return { ok: false as const, reason: 'SCOPE_NOT_ALLOWED' };
  }
  const parsed = definition.schema.safeParse(value);
  if (!parsed.success) return { ok: false as const, reason: 'INVALID_VALUE', issues: parsed.error.issues };
  return { ok: true as const, value: parsed.data };
}
