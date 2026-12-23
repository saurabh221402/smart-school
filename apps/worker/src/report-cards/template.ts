import type { GradeBand } from '@smartschool/contracts';
import type { StudentTermResult, TermResults } from '@smartschool/db';
import { t } from '@smartschool/i18n';
import type { Language } from '@smartschool/contracts';

export interface CardContext {
  school: string;
  branch: string;
  address: string;
  board: string;
  academicYear: string;
  sectionName: string;
  logoDataUrl: string | null;
  brandColor: string;
  languages: Array<Language>;
  generatedOn: string; // DD-MM-YYYY
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Label in the school's document languages, e.g. "Subject / विषय" (FR-I18N-03). */
function L(langs: Array<Language>, key: string, vars: Record<string, string | number> = {}): string {
  return langs.map((l) => t(l, `reportCard.${key}`, vars)).filter((v, i, a) => a.indexOf(v) === i).join(' / ');
}

function cell(v: { value: number | null; code: string | null; maxMarks: number }, langs: Array<Language>) {
  if (v.code === 'AB') return L(langs.slice(0, 1), 'absent');
  if (v.code === 'EX') return L(langs.slice(0, 1), 'exempt');
  if (v.code === 'ML') return L(langs.slice(0, 1), 'medical');
  return v.value === null ? '–' : `${v.value}`;
}

/** Self-contained A4 HTML for one student; printed to PDF by headless Chromium (FR-EXM-05). */
export function reportCardHtml(r: TermResults, s: StudentTermResult, ctx: CardContext): string {
  const langs = ctx.languages.length ? ctx.languages : (['en'] as Array<Language>);
  const exams = r.exams;
  const examMax = (examId: string) => s.subjects.map((x) => x.exams.find((e) => e.examId === examId)?.maxMarks ?? 0).find((m) => m > 0) ?? 0;
  const pct = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)}`);
  const bands = r.bands as GradeBand[];
  const remarkKinds = ['teacher', ...r.scheme.blocks].filter((k) => s.remarks[k]);
  return `<!DOCTYPE html><html lang="${langs[0]}"><head><meta charset="utf-8"><title>${esc(s.name)}</title><style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans", "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif; color: #111; font-size: 10.5pt; margin: 0; }
  header { display: flex; gap: 12px; align-items: center; border-bottom: 3px solid ${esc(ctx.brandColor)}; padding-bottom: 8px; }
  header img { width: 56px; height: 56px; object-fit: contain; }
  h1 { font-size: 17pt; margin: 0; } .muted { color: #555; font-size: 9pt; }
  h2 { font-size: 11pt; margin: 14px 0 6px; color: ${esc(ctx.brandColor)}; }
  .title { text-align: center; font-size: 13pt; font-weight: 700; margin: 10px 0 4px; letter-spacing: .5px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 16px; border: 1px solid #ccc; border-radius: 4px; padding: 8px; }
  .grid b { display: block; font-size: 8.5pt; color: #555; font-weight: 500; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: center; }
  th { background: #f2f4f7; font-size: 9pt; } td.l, th.l { text-align: left; }
  tfoot td { font-weight: 700; background: #fafafa; }
  .row { display: flex; gap: 16px; } .row > div { flex: 1; }
  .remark { border: 1px solid #ccc; border-radius: 4px; padding: 6px 8px; min-height: 36px; margin-bottom: 6px; }
  .remark b { display: block; font-size: 8.5pt; color: #555; }
  .scale { font-size: 8.5pt; color: #444; }
  .sign { display: flex; justify-content: space-between; margin-top: 36px; }
  .sign div { width: 30%; border-top: 1px solid #333; text-align: center; padding-top: 4px; font-size: 9pt; }
  footer { margin-top: 12px; font-size: 8pt; color: #777; text-align: center; }
</style></head><body>
<header>${ctx.logoDataUrl ? `<img src="${ctx.logoDataUrl}" alt="">` : ''}<div><h1>${esc(ctx.school)}</h1><div class="muted">${esc(ctx.branch)}${ctx.address ? ` · ${esc(ctx.address)}` : ''} · ${esc(ctx.board)}</div></div></header>
<div class="title">${esc(L(langs, 'title'))} — ${esc(r.term.name)}</div>
<div class="grid">
  <div><b>${esc(L(langs, 'student'))}</b>${esc(s.name)}</div>
  <div><b>${esc(L(langs, 'admissionNo'))}</b>${esc(s.admissionNo)}</div>
  <div><b>${esc(L(langs, 'academicYear'))}</b>${esc(ctx.academicYear)}</div>
  <div><b>${esc(L(langs, 'classSection'))}</b>${esc(`${r.className}-${ctx.sectionName}`)}</div>
  <div><b>${esc(L(langs, 'rollNo'))}</b>${esc(s.rollNo ?? '–')}</div>
  <div><b>${esc(L(langs, 'attendance'))}</b>${s.attendance.total ? esc(L(langs.slice(0, 1), 'attendanceValue', { present: s.attendance.present, total: s.attendance.total, pct: s.attendance.pct ?? 0 })) : '–'}</div>
</div>
<h2>${esc(L(langs, 'scholastic'))}</h2>
<table><thead><tr><th class="l">${esc(L(langs, 'subject'))}</th>${exams.map((e) => `<th>${esc(e.name)}<br><span class="muted">(${examMax(e.id)})</span></th>`).join('')}<th>${esc(L(langs, 'termScore'))}</th><th>${esc(L(langs, 'grade'))}</th></tr></thead>
<tbody>${s.subjects.map((sub) => `<tr><td class="l">${esc(langs.includes('hi') && sub.nameHi ? `${sub.name} / ${sub.nameHi}` : sub.name)}</td>${exams.map((e) => `<td>${esc(cell(sub.exams.find((x) => x.examId === e.id) ?? { value: null, code: null, maxMarks: 0 }, langs))}</td>`).join('')}<td>${pct(sub.percent)}</td><td>${esc(sub.grade ?? '–')}</td></tr>`).join('')}</tbody>
<tfoot><tr><td class="l">${esc(L(langs, 'overall'))}</td><td colspan="${exams.length}"></td><td>${pct(s.percent)}</td><td>${esc(s.grade ?? '–')}</td></tr>
${r.term.order > 1 ? `<tr><td class="l">${esc(L(langs, 'cumulative'))}</td><td colspan="${exams.length}"></td><td>${pct(s.cumulative)}</td><td>${esc(s.cumulativeGrade ?? '–')}</td></tr>` : ''}</tfoot></table>
<div class="row">
  ${s.coScholastic.length ? `<div><h2>${esc(L(langs, 'coScholastic'))}</h2><table><thead><tr><th class="l">${esc(L(langs, 'area'))}</th><th>${esc(L(langs, 'grade'))}</th></tr></thead><tbody>${s.coScholastic.map((c) => `<tr><td class="l">${esc(c.name)}</td><td>${esc(c.grade ?? '–')}</td></tr>`).join('')}</tbody></table></div>` : ''}
  <div><h2>${esc(L(langs, 'gradingScale'))}</h2><div class="scale">${bands.map((b) => `${esc(b.grade)}: ${b.min}–${Math.floor(b.max)}`).join(' · ')}</div></div>
</div>
${remarkKinds.length ? `<h2>${esc(L(langs, 'remarksTitle'))}</h2>${remarkKinds.map((k) => `<div class="remark"><b>${esc(L(langs, k === 'teacher' ? 'remarks' : k))}</b>${esc(s.remarks[k])}</div>`).join('')}` : ''}
<div class="sign"><div>${esc(L(langs, 'classTeacher'))}</div><div>${esc(L(langs, 'principal'))}</div><div>${esc(L(langs, 'parent'))}</div></div>
<footer>${esc(L(langs.slice(0, 1), 'generated', { date: ctx.generatedOn }))}</footer>
</body></html>`;
}
