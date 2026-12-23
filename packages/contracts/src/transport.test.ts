import { describe, expect, it } from 'vitest';
import { capacityWarning, etaMinutes, slabFor } from './transport';

describe('transport', () => {
  it('FR-TRN-01 picks the smallest covering slab', () => {
    const slabs = [{ maxKm: 10, id: 'b' }, { maxKm: 5, id: 'a' }, { maxKm: 20, id: 'c' }];
    expect(slabFor(slabs, 3)?.id).toBe('a');
    expect(slabFor(slabs, 5)?.id).toBe('a');
    expect(slabFor(slabs, 5.1)?.id).toBe('b');
    expect(slabFor(slabs, 25)).toBeNull();
  });
  it('FR-TRN-01 warns near and over capacity', () => {
    expect(capacityWarning(30, 40)).toBeNull();
    expect(capacityWarning(36, 40)).toBe('near');
    expect(capacityWarning(41, 40)).toBe('over');
    expect(capacityWarning(10, null)).toBeNull();
  });
  it('FR-TRN-02 estimates minutes to a stop', () => {
    const a = { latitude: 26.85, longitude: 80.95 };
    const b = { latitude: 26.86, longitude: 80.95 }; // ~1.1 km
    expect(etaMinutes(a, b, 30)).toBe(3);
    expect(etaMinutes(a, b)).toBe(5); // default 20 km/h
    expect(etaMinutes(a, a)).toBe(0);
  });
});
