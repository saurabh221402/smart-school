export interface ClassRow {
  id: string;
  name: string;
  nameHi: string | null;
  order: number;
  stream: 'none' | 'science' | 'commerce' | 'humanities';
  subjects: Array<{ subjectId: string; code: string; name: string; isOptional: boolean }>;
  sections: Array<{ id: string; name: string; capacity: number; room: string | null; students: number; classTeacher: { membershipId: string; name: string | null } | null }>;
}
export interface ClassesResponse {
  academicYear: { id: string; name: string; status: string };
  classes: ClassRow[];
}
export interface StudentSummary {
  id: string;
  admissionNo: string;
  name: string;
  status: 'active' | 'left' | 'passed_out';
  className: string | null;
  sectionName: string | null;
  sectionId: string | null;
  rollNo: number | null;
  guardianName: string | null;
  guardianMobile: string | null;
}
export interface StudentProfile {
  id: string;
  admissionNo: string;
  firstName: string;
  middleName: string | null;
  lastName: string | null;
  dob: string | null;
  gender: 'male' | 'female' | 'other' | null;
  bloodGroup: string | null;
  category: string | null;
  religion: string | null;
  aadhaarLast4: string | null;
  apaarId: string | null;
  pen: string | null;
  previousSchool: string | null;
  address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string };
  medicalNotes: string | null;
  photoFileId: string | null;
  status: 'active' | 'left' | 'passed_out';
  leftOn: string | null;
  leftReason: string | null;
  admittedOn: string;
  completeness: number;
  canManage: boolean;
  guardians: Array<{ linkId: string; guardianId: string; name: string; relation: string; mobile: string | null; email: string | null; occupation: string | null; isPrimary: boolean; activated: boolean }>;
  enrolments: Array<{ id: string; academicYear: string | null; isCurrent: boolean; className: string; sectionName: string; sectionId: string; rollNo: number | null; status: string }>;
}
export interface StaffRow {
  id: string;
  employeeCode: string;
  name: string;
  mobile: string;
  email: string | null;
  designation: string | null;
  department: string | null;
  type: 'teaching' | 'non_teaching';
  status: 'active' | 'left';
  role: string | null;
  activated: boolean;
  joinedOn: string | null;
  qualification: string | null;
}
export type FieldModes = Record<string, Record<string, 'required' | 'optional' | 'hidden'>>;

export const fullName = (s: { firstName: string; middleName?: string | null; lastName?: string | null }) => [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ');
export const ddmmyyyy = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('-') : '');
export const sectionLabel = (c: { name: string; stream: string }, s: { name: string }) => `${c.name}${c.stream !== 'none' ? ` ${c.stream.slice(0, 3)}` : ''}-${s.name}`;

/** Today's date in the school's timezone (PRD 13), not the device's UTC offset. */
export const todayIso = (timeZone = 'Asia/Kolkata') =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
