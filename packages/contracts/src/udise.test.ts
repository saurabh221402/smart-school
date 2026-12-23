import { describe, expect, it } from 'vitest';
import { UDISE_COLUMNS, udiseMissing, udiseRow, type UdiseSource } from './udise';

const base: UdiseSource = {
  admissionNo: 'MAIN/2026/0001', firstName: 'Aarav', middleName: null, lastName: 'Sharma', dob: '2016-04-09', gender: 'male', category: 'OBC', religion: 'Hindu', bloodGroup: 'B+',
  apaarId: null, pen: null, admittedOn: '2026-04-01', address: { line1: '12 Lajpat Nagar', city: 'Delhi', state: 'Delhi', pincode: '110024' }, className: '5', section: 'A', rollNo: 3,
  father: 'Rajesh Sharma', mother: 'Sunita Sharma', guardian: null, mobile: '9876543210', email: null, udise: { motherTongue: 'Hindi', bpl: false, ews: false, cwsn: false }, defaultMedium: 'English',
};

describe('FR-RPT-02 UDISE+ export', () => {
  it('maps a student to SDMS columns', () => {
    const row = udiseRow(base);
    expect(row).toHaveLength(UDISE_COLUMNS.length);
    expect(row.slice(0, 5)).toEqual(['Aarav Sharma', 'Male', '09/04/2016', 'Sunita Sharma', 'Rajesh Sharma']);
    expect(row[13]).toBe('Not applicable'); // Hindu: not a notified minority
    expect(row[19]).toBe('Yes'); // Indian national by default
    expect(row[26]).toBe('English'); // branch medium
    expect(udiseMissing(row)).toEqual([]);
  });
  it('lists missing mandatory fields and never exports Aadhaar', () => {
    const row = udiseRow({ ...base, mother: null, dob: null, udise: {}, religion: 'Muslim' });
    expect(row[6]).toBe('');
    expect(row[13]).toBe('Muslim');
    expect(udiseMissing(row)).toEqual(["Mother's Name", 'Date of Birth (DD/MM/YYYY)', 'Mother Tongue', 'BPL Beneficiary', 'EWS / Disadvantaged Group', 'CWSN'].sort((a, b) => UDISE_COLUMNS.findIndex((c) => c[0] === a) - UDISE_COLUMNS.findIndex((c) => c[0] === b)));
  });
});
