import { z } from 'zod';

/**
 * FR-RPT-02 UDISE+ Student Database Management System (SDMS) data. [ASSUMPTION: field list follows the
 * UDISE+ student DCF (general, enrolment and facility profiles); schools confirm against the portal's
 * current bulk template.] Full Aadhaar is never stored (PRD 10.3): it is left for entry on the portal.
 */
export const zUdise = z.object({
  motherTongue: z.string().trim().max(40).optional(),
  bpl: z.boolean().optional(),
  aay: z.boolean().optional(),
  ews: z.boolean().optional(),
  cwsn: z.boolean().optional(),
  impairment: z.string().trim().max(60).optional(),
  indianNational: z.boolean().optional(),
  mediumOfInstruction: z.string().trim().max(40).optional(),
  heightCm: z.number().min(30).max(250).optional(),
  weightKg: z.number().min(5).max(200).optional(),
});
export type UdiseExtra = z.infer<typeof zUdise>;

export interface UdiseSource {
  admissionNo: string; firstName: string; middleName: string | null; lastName: string | null; dob: string | null; gender: string | null;
  category: string | null; religion: string | null; bloodGroup: string | null; apaarId: string | null; pen: string | null; admittedOn: string;
  address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string };
  className: string | null; section: string | null; rollNo: number | null;
  father: string | null; mother: string | null; guardian: string | null; mobile: string | null; email: string | null;
  udise: UdiseExtra; defaultMedium: string | null;
}

const MINORITY: Record<string, string> = { muslim: 'Muslim', christian: 'Christian', sikh: 'Sikh', buddhist: 'Buddhist', parsi: 'Parsi', jain: 'Jain' };
const yn = (v: boolean | undefined) => (v === undefined ? '' : v ? 'Yes' : 'No');

/** Column, mandatory flag and value, in SDMS order. */
export const UDISE_COLUMNS = [
  ['Student Name', true], ['Gender', true], ['Date of Birth (DD/MM/YYYY)', true], ["Mother's Name", true], ["Father's Name", true], ["Guardian's Name", false],
  ['Aadhaar Number', false], ['Address', true], ['Pincode', true], ['Mobile Number', true], ['Email', false], ['Mother Tongue', true],
  ['Social Category', true], ['Minority Group', true], ['BPL Beneficiary', true], ['AAY Beneficiary', false], ['EWS / Disadvantaged Group', true],
  ['CWSN', true], ['Type of Impairment', false], ['Indian National', true], ['Blood Group', false], ['Admission Number', true],
  ['Admission Date (DD/MM/YYYY)', true], ['Class', true], ['Section', true], ['Roll Number', true], ['Medium of Instruction', true],
  ['APAAR ID', false], ['PEN', false], ['Height (cm)', false], ['Weight (kg)', false],
] as const;

const dmy = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

export function udiseRow(s: UdiseSource): string[] {
  const u = s.udise;
  const religion = (s.religion ?? '').toLowerCase();
  const minority = religion ? (MINORITY[religion] ?? 'Not applicable') : '';
  const gender = s.gender === 'male' ? 'Male' : s.gender === 'female' ? 'Female' : s.gender === 'other' ? 'Transgender' : '';
  const category = s.category === 'GEN' ? 'General' : s.category === 'EWS' ? 'General' : (s.category ?? '');
  const ews = u.ews ?? (s.category === 'EWS' ? true : undefined);
  const address = [s.address.line1, s.address.line2, s.address.city, s.address.state].filter(Boolean).join(', ');
  return [
    [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' '), gender, dmy(s.dob), s.mother ?? '', s.father ?? '', s.guardian ?? '',
    '', address, s.address.pincode ?? '', s.mobile ?? '', s.email ?? '', u.motherTongue ?? '',
    category, minority, yn(u.bpl), yn(u.aay), yn(ews),
    yn(u.cwsn), u.cwsn ? (u.impairment ?? '') : '', yn(u.indianNational ?? true), s.bloodGroup ?? '', s.admissionNo,
    dmy(s.admittedOn), s.className ?? '', s.section ?? '', s.rollNo === null ? '' : String(s.rollNo), u.mediumOfInstruction ?? s.defaultMedium ?? '',
    s.apaarId ?? '', s.pen ?? '', u.heightCm === undefined ? '' : String(u.heightCm), u.weightKg === undefined ? '' : String(u.weightKg),
  ];
}

/** Mandatory columns that are empty for this row (the coverage check). */
export function udiseMissing(row: string[]): string[] {
  return UDISE_COLUMNS.flatMap(([name, mandatory], i) => (mandatory && !row[i] ? [name] : []));
}
