import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members']) => as(t, tok[role]!, w.members[role].membershipId);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
let slug: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 4); // guardians alternate en/hi
  slug = (await api('principal').get('/api/v1/website').expect(200)).body.slug;
  await api('principal').put('/api/v1/website').send({ published: true, academics: 'CBSE curriculum with robotics club.', resultsHighlights: 'Class 10: 100% pass.' }).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-I18N-04 notices in two languages', () => {
  it('Hindi-speaking parents get the Hindi version; others (and missing translations) get English', async () => {
    const r = await api('principal').post('/api/v1/notices').send({ title: 'Holiday tomorrow', body: 'School is closed tomorrow.', titleHi: 'कल अवकाश', bodyHi: 'कल स्कूल बंद रहेगा।', onWebsite: true, targets: [{ type: 'section', id: s.sectionA }], channels: ['whatsapp'] }).expect(201);
    const msgs = await t.owner.message.findMany({ where: { noticeId: r.body.id, channel: 'whatsapp' } });
    const byLang = (l: string) => msgs.filter((m) => m.language === l).map((m) => (m.payload as { title: string }).title);
    expect(byLang('hi').every((x) => x === 'कल अवकाश')).toBe(true);
    expect(byLang('en').every((x) => x === 'Holiday tomorrow')).toBe(true);
    expect(byLang('hi').length).toBeGreaterThan(0);
    const plain = await api('principal').post('/api/v1/notices').send({ title: 'PTM on Friday', body: 'Please come at 10.', targets: [{ type: 'section', id: s.sectionA }], channels: ['whatsapp'] }).expect(201);
    const fallback = await t.owner.message.findMany({ where: { noticeId: plain.body.id, language: 'hi' } });
    expect(fallback.every((m) => (m.payload as { title: string }).title === 'PTM on Friday')).toBe(true);
  });
});

describe('FR-WEB-01 full school website', () => {
  it('shows academics, results, website notices and the photo gallery', async () => {
    await api('teacher').post('/api/v1/website/gallery').attach('file', PNG, 'campus.png').expect(403);
    await api('principal').post('/api/v1/website/gallery').attach('file', Buffer.from('%PDF-1.4 x'), 'brochure.pdf').expect(400);
    const g = await api('principal').post('/api/v1/website/gallery').attach('file', PNG, 'campus.png').expect(201);
    expect(g.body).toHaveLength(1);
    const site = await t.http().get(`/api/v1/public/sites/${slug}`).expect(200);
    expect(site.body).toMatchObject({ academics: 'CBSE curriculum with robotics club.', resultsHighlights: 'Class 10: 100% pass.' });
    expect(site.body.gallery).toHaveLength(1);
    expect(site.body.notices.map((n: { title: string }) => n.title)).toEqual(['Holiday tomorrow']);
    expect(site.body.notices[0].titleHi).toBe('कल अवकाश');
    await api('principal').delete(`/api/v1/website/gallery/${g.body[0].id}`).expect(200);
    expect((await t.http().get(`/api/v1/public/sites/${slug}`).expect(200)).body.gallery).toHaveLength(0);
  });
});
