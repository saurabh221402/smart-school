export interface SectionStatus {
  sectionId: string;
  label: string;
  students: number;
  marked: boolean;
  markedAt: string | null;
  counts: Record<'present' | 'absent' | 'late' | 'half_day' | 'on_leave', number>;
  pct: number | null;
}
