/**
 * Calendar dates are in the branch's timezone (PRD 13), never the server's. Returns the date
 * as a UTC-midnight Date, which is how @db.Date columns are stored.
 */
export function todayIn(timeZone = 'Asia/Kolkata', now = new Date()): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(`${ymd}T00:00:00.000Z`);
}

export function todayIsoIn(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return todayIn(timeZone, now).toISOString().slice(0, 10);
}
