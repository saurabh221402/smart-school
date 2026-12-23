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

describe('FR-ATT-00 attendance modes', () => {
  it('derives the day from periods and applies a mode from its start date', async () => {
    const { attendanceModeOn, deriveDailyStatus } = await import('./attendance');
    expect(deriveDailyStatus(['present', 'absent', 'present', 'absent'], 50)).toBe('present');
    expect(deriveDailyStatus(['present', 'absent', 'absent', 'absent'], 50)).toBe('half_day');
    expect(deriveDailyStatus(['absent', 'absent'], 50)).toBe('absent');
    expect(deriveDailyStatus(['on_leave', 'on_leave'], 50)).toBe('on_leave');
    expect(deriveDailyStatus(['on_leave', 'present'], 50)).toBe('present');
    expect(deriveDailyStatus(['present', 'absent'], 100)).toBe('half_day');
    expect(deriveDailyStatus(['late', 'late'], 100)).toBe('late');
    expect(deriveDailyStatus([], 50)).toBeNull();
    expect(attendanceModeOn('period_wise', '2027-01-01', '2026-12-31')).toBe('daily');
    expect(attendanceModeOn('period_wise', '2027-01-01', '2027-01-01')).toBe('period_wise');
  });
});
