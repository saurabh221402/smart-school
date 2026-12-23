import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OpenLibraryLookup } from './books';
import { Msg91Sms } from './msg91';
import { RazorpayGateway } from './razorpay';
import { WhatsAppCloudProvider } from './whatsapp-cloud';

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { body: {} };
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('RazorpayGateway (PRD 15)', () => {
  it('FR-FEE-07 creates an order with server amount and returns our checkout page', async () => {
    const f = fakeFetch([{ body: { id: 'order_ABC123', amount: 150000 } }]);
    const g = new RazorpayGateway('rzp_test_key', 'secret', 'whsec', 'https://app.example.in', f.fn);
    const o = await g.createOrder({ amountPaise: 150000, currency: 'INR', receipt: 'pay-1', notes: { paymentId: 'pay-1' }, linkedAccountId: 'acc_1' });
    expect(o.orderId).toBe('order_ABC123');
    expect(o.checkoutUrl).toBe('https://app.example.in/pay/razorpay?order=order_ABC123&amount=150000&key=rzp_test_key');
    const sent = JSON.parse(String(f.calls[0]!.init.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({ amount: 150000, currency: 'INR', receipt: 'pay-1', transfers: [{ account: 'acc_1', amount: 150000 }] });
    expect(String((f.calls[0]!.init.headers as Record<string, string>).authorization)).toBe(`Basic ${Buffer.from('rzp_test_key:secret').toString('base64')}`);
  });

  it('FR-FEE-07 verifies the webhook signature over the raw body', () => {
    const g = new RazorpayGateway('rzp_test_key', 'secret', 'whsec', 'https://app.example.in', fakeFetch([]).fn);
    const body = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 5000, method: 'upi' } } } }));
    const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
    expect(g.verifyWebhook(body, { 'x-razorpay-signature': sig })).toMatchObject({ type: 'payment.captured', orderId: 'order_1', paymentId: 'pay_1', amountPaise: 5000 });
    expect(() => g.verifyWebhook(body, { 'x-razorpay-signature': createHmac('sha256', 'other').update(body).digest('hex') })).toThrow();
    expect(() => g.verifyWebhook(body, {})).toThrow();
  });

  it('FR-FEE-12 lists settled payments only from the recon report', async () => {
    const f = fakeFetch([{ body: { items: [
      { type: 'payment', entity_id: 'pay_1', payment_id: null, amount: 5000, fee: 10, settled: true, settled_at: 1767000000, settlement_id: 'setl_1' },
      { type: 'refund', entity_id: 'rfnd_1', payment_id: 'pay_2', amount: 100, fee: 0, settled: true, settled_at: 1767000000, settlement_id: 'setl_1' },
      { type: 'payment', entity_id: 'pay_3', payment_id: null, amount: 700, fee: 1, settled: false, settled_at: null, settlement_id: null },
    ] } }]);
    const g = new RazorpayGateway('rzp_test_key', 'secret', 'whsec', 'https://app.example.in', f.fn);
    const day = new Date('2026-12-20T00:00:00Z');
    const s = await g.listSettlements(day, day);
    expect(s).toEqual([{ settlementId: 'setl_1', paymentId: 'pay_1', amountPaise: 5000, feePaise: 10, settledAt: new Date(1767000000 * 1000) }]);
    expect(f.calls[0]!.url).toContain('/settlements/recon/combined?year=2026&month=12&day=20');
  });

  it('refuses to start without credentials', () => {
    expect(() => new RazorpayGateway('', 's', 'w', 'https://x')).toThrow();
  });
});

describe('WhatsAppCloudProvider (PRD 15)', () => {
  const cfg = { phoneNumberId: '123', accessToken: 'tok', appSecret: 'appsec', verifyToken: 'vt' };

  it('FR-COM-02 sends an approved template with named parameters', async () => {
    const f = fakeFetch([{ body: { messages: [{ id: 'wamid.1' }] } }]);
    const p = new WhatsAppCloudProvider(cfg, f.fn);
    const r = await p.sendTemplate({ to: '+919812345678', templateKey: 'absence_alert', language: 'hi', category: 'utility', params: { student: 'Aarav', date: '22 Dec', school: 'GV' } });
    expect(r).toMatchObject({ providerRef: 'wamid.1', status: 'sent' });
    const body = JSON.parse(String(f.calls[0]!.init.body)) as { to: string; template: { name: string; language: { code: string }; components: Array<{ parameters: Array<{ parameter_name: string; text: string }> }> } };
    expect(body.to).toBe('919812345678');
    expect(body.template.name).toBe('ss_absence_alert');
    expect(body.template.language.code).toBe('hi');
    expect(body.template.components[0]!.parameters.map((x) => x.parameter_name)).toEqual(['student', 'date', 'school']);
  });

  it('FR-ATT-03 permanent errors fail at once so the SMS fallback runs; server errors retry', async () => {
    const p = new WhatsAppCloudProvider(cfg, fakeFetch([{ status: 400, body: { error: { code: 131026 } } }, { status: 503, body: {} }]).fn);
    const msg = { to: '+919812345678', templateKey: 'notice', language: 'en' as const, category: 'utility' as const, params: {} };
    expect(await p.sendTemplate(msg)).toMatchObject({ status: 'failed', error: 'meta 131026' });
    await expect(p.sendTemplate(msg)).rejects.toThrow();
  });

  it('FR-ATT-03 parses signed delivery receipts', () => {
    const p = new WhatsAppCloudProvider(cfg, fakeFetch([]).fn);
    const body = Buffer.from(JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'delivered' }, { id: 'wamid.2', status: 'failed', errors: [{ code: 131049 }] }, { id: 'wamid.3', status: 'sent' }] } }] }] }));
    const sig = `sha256=${createHmac('sha256', 'appsec').update(body).digest('hex')}`;
    expect(p.parseWebhook(body, { 'x-hub-signature-256': sig })).toEqual([
      { providerRef: 'wamid.1', status: 'delivered' },
      { providerRef: 'wamid.2', status: 'failed', error: 'meta 131049' },
    ]);
    expect(() => p.parseWebhook(body, { 'x-hub-signature-256': 'sha256=00' })).toThrow();
  });
});

describe('Msg91Sms (PRD 15)', () => {
  it('FR-AUTH-02 sends with the DLT template mapped from our key', async () => {
    const f = fakeFetch([{ body: '3a6b7c8d9e0f1a2b3c4d5e6f' }]);
    const s = new Msg91Sms({ authKey: 'k', sender: 'SMTSCL', templates: { otp: '1107000000000000001' } }, f.fn);
    const r = await s.send({ to: '+919812345678', templateKey: 'otp', text: '123456 is your smartSchool OTP.' });
    expect(r.status).toBe('sent');
    expect(f.calls[0]!.url).toContain('DLT_TE_ID=1107000000000000001');
    expect(f.calls[0]!.url).toContain('mobiles=919812345678');
  });

  it('fails without a registered DLT template instead of sending unregistered text', async () => {
    const s = new Msg91Sms({ authKey: 'k', sender: 'SMTSCL', templates: {} }, fakeFetch([]).fn);
    expect(await s.send({ to: '+919812345678', templateKey: 'notice', text: 'x' })).toMatchObject({ status: 'failed', error: 'no_dlt_template' });
  });
});

describe('FR-LIB-01 Open Library lookup', () => {
  it('maps the books API and returns null on failure', async () => {
    const ok = new OpenLibraryLookup((async () => new Response(JSON.stringify({ 'ISBN:9780143333623': { title: 'Malgudi Days', authors: [{ name: 'R. K. Narayan' }], publishers: [{ name: 'Penguin' }], publish_date: 'March 2006', number_of_pages: 256 } }))) as typeof fetch);
    expect(await ok.lookup('9780143333623')).toEqual({ title: 'Malgudi Days', authors: ['R. K. Narayan'], publisher: 'Penguin', year: 2006, pages: 256 });
    const down = new OpenLibraryLookup((async () => { throw new Error('offline'); }) as typeof fetch);
    expect(await down.lookup('9780143333623')).toBeNull();
    const empty = new OpenLibraryLookup((async () => new Response('{}')) as typeof fetch);
    expect(await empty.lookup('1')).toBeNull();
  });
});

describe('FR-WEB-03 WhatsApp inbound replies', () => {
  it('passes inbound text (for STOP opt-out) along with delivery updates', () => {
    const p = new WhatsAppCloudProvider({ phoneNumberId: '1', accessToken: 't', appSecret: 'secret', verifyToken: 'v' });
    const body = Buffer.from(JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '919876500011', type: 'text', text: { body: 'STOP' } }] } }] }] }));
    const sig = `sha256=${createHmac('sha256', 'secret').update(body).digest('hex')}`;
    expect(p.parseWebhook(body, { 'x-hub-signature-256': sig })).toEqual([{ status: 'inbound', from: '919876500011', text: 'STOP' }]);
  });
});
