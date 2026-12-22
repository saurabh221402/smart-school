/**
 * Import template columns (FR-ONB-03). `key` is the internal field; `header` is what the
 * template shows. Parsing matches headers case- and space-insensitively.
 */
export interface ColumnDef {
  key: string;
  header: string;
  required?: boolean;
  example: string;
  note?: string;
}

export const STUDENT_COLUMNS: ColumnDef[] = [
  { key: 'admissionNo', header: 'Admission No', required: true, example: 'MAIN/2026/0001', note: 'Unique in the branch' },
  { key: 'firstName', header: 'First Name', required: true, example: 'Aarav' },
  { key: 'middleName', header: 'Middle Name', example: '' },
  { key: 'lastName', header: 'Last Name', example: 'Sharma' },
  { key: 'dob', header: 'Date of Birth', example: '14-06-2016', note: 'DD-MM-YYYY' },
  { key: 'gender', header: 'Gender', example: 'M', note: 'M, F or O' },
  { key: 'className', header: 'Class', required: true, example: '5', note: 'Nursery, LKG, UKG, 1 … 12' },
  { key: 'sectionName', header: 'Section', required: true, example: 'A' },
  { key: 'stream', header: 'Stream', example: '', note: 'Science, Commerce or Humanities (classes 11-12)' },
  { key: 'rollNo', header: 'Roll No', example: '1' },
  { key: 'bloodGroup', header: 'Blood Group', example: 'B+' },
  { key: 'category', header: 'Category', example: 'GEN', note: 'GEN, OBC, SC, ST, EWS' },
  { key: 'apaarId', header: 'APAAR ID', example: '', note: '12 digits' },
  { key: 'pen', header: 'PEN', example: '', note: '11 digits' },
  { key: 'aadhaarLast4', header: 'Aadhaar Last 4', example: '4321', note: 'Only the last 4 digits. Never enter the full number.' },
  { key: 'addressLine1', header: 'Address', example: 'House 12, Sector 7' },
  { key: 'city', header: 'City', example: 'New Delhi' },
  { key: 'state', header: 'State', example: 'Delhi' },
  { key: 'pincode', header: 'Pincode', example: '110075' },
  { key: 'previousSchool', header: 'Previous School', example: '' },
  { key: 'fatherName', header: 'Father Name', example: 'Rakesh Sharma' },
  { key: 'fatherMobile', header: 'Father Mobile', example: '9876543210' },
  { key: 'motherName', header: 'Mother Name', example: 'Priya Sharma' },
  { key: 'motherMobile', header: 'Mother Mobile', example: '9876543211' },
  { key: 'guardianName', header: 'Guardian Name', example: '' },
  { key: 'guardianMobile', header: 'Guardian Mobile', example: '' },
  { key: 'guardianRelation', header: 'Guardian Relation', example: '', note: 'guardian, grandparent, sibling, other' },
  { key: 'primaryContact', header: 'Primary Contact', example: 'Father', note: 'Father, Mother or Guardian' },
  { key: 'language', header: 'Message Language', example: 'en', note: 'en or hi' },
];

export const STAFF_COLUMNS: ColumnDef[] = [
  { key: 'employeeCode', header: 'Employee Code', example: 'EMP-0001', note: 'Leave empty to generate' },
  { key: 'name', header: 'Name', required: true, example: 'Neha Gupta' },
  { key: 'mobile', header: 'Mobile', required: true, example: '9876500001' },
  { key: 'email', header: 'Email', example: 'neha@example.com' },
  { key: 'designation', header: 'Designation', example: 'TGT Mathematics' },
  { key: 'department', header: 'Department', example: 'Mathematics' },
  { key: 'type', header: 'Type', example: 'Teaching', note: 'Teaching or Non-teaching' },
  { key: 'role', header: 'Role', example: 'teacher', note: 'teacher, staff, accountant, branch_admin' },
  { key: 'joinedOn', header: 'Joining Date', example: '01-04-2024', note: 'DD-MM-YYYY' },
  { key: 'qualification', header: 'Qualification', example: 'M.Sc., B.Ed.' },
];

export const normalizeHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
