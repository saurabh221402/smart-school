import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailMessage, EmailProvider, SendResult } from './types';

/** SMTP email (works with Amazon SES SMTP, Zoho, Google Workspace relay). */
export class SmtpEmail implements EmailProvider {
  readonly key = 'smtp';
  private readonly transport: Transporter;

  constructor(private readonly cfg: { url: string; from: string }) {
    if (!cfg.url || !cfg.from) throw new Error('SMTP needs SMTP_URL and EMAIL_FROM');
    this.transport = nodemailer.createTransport(cfg.url);
  }

  async send(msg: EmailMessage): Promise<SendResult> {
    const info = await this.transport.sendMail({
      from: this.cfg.from,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
    });
    return { providerRef: String(info.messageId ?? ''), status: 'sent', costCredits: 0 };
  }
}
