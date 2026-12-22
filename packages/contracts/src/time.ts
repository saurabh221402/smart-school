/**
 * Calendar dates and clock times are in the branch's timezone (PRD 13), never the server's.
 * Dates return as UTC-midnight Date objects, which is how @db.Date columns are stored.
 */
export function todayIn(timeZone = 'Asia/Kolkata', now = new Date()): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(`${ymd}T00:00:00.000Z`);
}

export function todayIsoIn(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return todayIn(timeZone, now).toISOString().slice(0, 10);
}

/** Local wall-clock time as "HH:MM" in the timezone. */
export function localTime(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const parseIsoDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
