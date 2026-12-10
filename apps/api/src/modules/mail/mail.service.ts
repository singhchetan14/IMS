import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends email. Two transports:
 * - console (default): writes each message to the API log. For development and for shops that
 *   have no mail server yet; never use it in production with EMAIL_VERIFICATION=on, because
 *   verification links would sit in the logs.
 * - smtp: any SMTP server (SMTP_URL), for example Amazon SES, a Nepali hosting provider's
 *   mailbox, or a self-hosted relay.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | undefined;
  /** Messages sent through the console transport while NODE_ENV=test, newest last. */
  readonly testOutbox: MailMessage[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  onModuleInit(): void {
    if (this.env.MAIL_TRANSPORT === 'smtp' && this.env.SMTP_URL) {
      this.transporter = createTransport(this.env.SMTP_URL);
    } else if (this.env.NODE_ENV === 'production' && this.env.EMAIL_VERIFICATION === 'on') {
      this.logger.warn(
        'EMAIL_VERIFICATION=on with MAIL_TRANSPORT=console: verification links are written to ' +
          'the log instead of being emailed. Set MAIL_TRANSPORT=smtp and SMTP_URL.',
      );
    }
  }

  async send(message: MailMessage): Promise<void> {
    if (this.transporter) {
      await this.transporter.sendMail({ from: this.env.MAIL_FROM, ...message });
      return;
    }
    if (this.env.NODE_ENV === 'test') {
      this.testOutbox.push(message);
      return;
    }
    this.logger.log(
      `Email (console transport) to ${message.to}: ${message.subject}\n${message.text}`,
    );
  }
}
