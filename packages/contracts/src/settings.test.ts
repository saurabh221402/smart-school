import { describe, expect, it } from 'vitest';
import { resolveSetting, validateSetting } from './settings';

describe('FR-TEN-06 settings resolution', () => {
  it('falls back to default', () => {
    expect(resolveSetting('attendance.notMarkedReminderAt', {})).toBe('10:30');
  });
  it('branch overrides organization overrides platform', () => {
    const layers = {
      platform: { 'communication.smsFallbackAfterMinutes': 20 },
      organization: { 'communication.smsFallbackAfterMinutes': 15 },
      branch: { 'communication.smsFallbackAfterMinutes': 5 },
    };
    expect(resolveSetting('communication.smsFallbackAfterMinutes', layers)).toBe(5);
    expect(resolveSetting('communication.smsFallbackAfterMinutes', { ...layers, branch: {} })).toBe(15);
  });
  it('ignores a layer the setting does not allow', () => {
    expect(resolveSetting('attendance.mode', { platform: { 'attendance.mode': 'period_wise' } })).toBe('daily');
  });
  it('skips invalid stored values', () => {
    expect(resolveSetting('attendance.mode', { branch: { 'attendance.mode': 'bogus' } })).toBe('daily');
  });
  it('validates scope and value', () => {
    expect(validateSetting('attendance.mode', 'daily', 'platform').ok).toBe(false);
    expect(validateSetting('attendance.mode', 'nope', 'branch').ok).toBe(false);
    expect(validateSetting('nope.key', 1, 'branch').ok).toBe(false);
    expect(validateSetting('attendance.mode', 'twice_daily', 'branch').ok).toBe(true);
  });
});
