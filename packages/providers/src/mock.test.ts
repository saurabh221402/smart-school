import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalFileStore, MockPaymentGateway } from './mock';

describe('MockPaymentGateway webhook verification (FR-FEE-07)', () => {
  const gw = new MockPaymentGateway('secret', 'http://x');
  const body = JSON.stringify({ type: 'payment.captured', orderId: 'o1', paymentId: 'p1', amountPaise: 100, method: 'upi' });
  it('accepts a correctly signed webhook', () => {
    const ev = gw.verifyWebhook(Buffer.from(body), { 'x-mock-signature': gw.sign(body) });
    expect(ev.type).toBe('payment.captured');
  });
  it('rejects a tampered body', () => {
    const sig = gw.sign(body);
    expect(() => gw.verifyWebhook(Buffer.from(body.replace('100', '1')), { 'x-mock-signature': sig })).toThrow('bad signature');
  });
  it('rejects a missing signature', () => {
    expect(() => gw.verifyWebhook(Buffer.from(body), {})).toThrow('missing signature');
  });
});

describe('LocalFileStore', () => {
  const store = new LocalFileStore(mkdtempSync(path.join(tmpdir(), 'ss-')), 'k', 'http://api');
  it('rejects path traversal', async () => {
    await expect(store.put('../../etc/x', Buffer.from('x'), 'text/plain')).rejects.toThrow('invalid file key');
  });
  it('signed URLs verify and expire', async () => {
    const url = new URL(await store.signedUrl('a/b.pdf', 600));
    const exp = Number(url.searchParams.get('exp'));
    const sig = url.searchParams.get('sig')!;
    expect(store.verify('a/b.pdf', exp, sig)).toBe(true);
    expect(store.verify('a/c.pdf', exp, sig)).toBe(false);
    expect(store.verify('a/b.pdf', Math.floor(Date.now() / 1000) - 1, sig)).toBe(false);
  });
});
