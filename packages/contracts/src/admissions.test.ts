import { describe, expect, it } from 'vitest';
import { conversionBySource, zApplication, zEnquiryUpdate } from './admissions';

describe('FR-ADM-02 pipeline helpers', () => {
  it('reports source-wise conversion from the furthest stage reached', () => {
    const r = conversionBySource([
      { source: 'website', stage: 'admitted', furthest: 'admitted' },
      { source: 'website', stage: 'lost', furthest: 'application' },
      { source: 'website', stage: 'enquiry', furthest: 'enquiry' },
      { source: 'walk_in', stage: 'visit_scheduled', furthest: 'visit_scheduled' },
    ]);
    expect(r[0]).toEqual({ source: 'website', enquiries: 3, visits: 2, applications: 2, admitted: 1, lost: 1, conversionPct: 33.3 });
    expect(r[1]).toMatchObject({ source: 'walk_in', visits: 1, applications: 0, conversionPct: 0 });
  });
  it('needs a reason for lost and admits only through an application', () => {
    expect(zEnquiryUpdate.safeParse({ stage: 'lost' }).success).toBe(false);
    expect(zEnquiryUpdate.safeParse({ stage: 'lost', lostReason: 'fees' }).success).toBe(true);
    expect(zEnquiryUpdate.safeParse({ stage: 'admitted' }).success).toBe(false);
  });
  it('FR-ADM-03 validates an application', () => {
    const ok = zApplication.safeParse({ classSought: '1', child: { firstName: 'Ira', dob: '2020-05-01' }, guardians: [{ name: 'Deepak Jain', relation: 'father', mobile: '9876543210' }] });
    expect(ok.success).toBe(true);
    expect(zApplication.safeParse({ classSought: '1', child: { firstName: 'Ira' }, guardians: [] }).success).toBe(false);
  });
});
