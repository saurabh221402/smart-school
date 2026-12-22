import webpush from 'web-push';
import type { MockOutbox } from './mock';
import type { PushPayload, PushProvider, PushTarget } from './types';

export class WebPushProvider implements PushProvider {
  readonly key = 'webpush';
  constructor(readonly publicKey: string, privateKey: string, subject: string) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  }
  async send(target: PushTarget, payload: PushPayload): Promise<'sent' | 'gone' | 'failed'> {
    try {
      await webpush.sendNotification(target, JSON.stringify(payload), { TTL: 24 * 3600, urgency: 'high' });
      return 'sent';
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? 'gone' : 'failed';
    }
  }
}

/** Records pushes when VAPID keys are not configured (development and tests). */
export class MockPush implements PushProvider {
  readonly key = 'mock';
  readonly publicKey = null;
  constructor(private readonly outbox: MockOutbox) {}
  async send(target: PushTarget, payload: PushPayload): Promise<'sent'> {
    this.outbox.record({ channel: 'email', to: target.endpoint.slice(-12), key: `push:${payload.title}`, body: payload.body });
    return 'sent';
  }
}
