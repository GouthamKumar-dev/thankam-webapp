import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import {
  maskEmailForLog,
  sanitizeNotificationError,
} from '../../common/utils/log-redaction.util';
import { Msg91Service } from './msg91.service';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface SendNotificationEmailOptions {
  toEmail: string;
  toName: string;
  subject: string;
  htmlContent: string;
  plainText?: string;
  templateId?: string;
  variables?: Record<string, any>;
  attachments?: EmailAttachment[];
}

export interface SmtpTransportConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly requireTLS?: boolean;
  readonly auth: {
    readonly user: string;
    readonly pass: string;
  };
  readonly tls: {
    readonly rejectUnauthorized: true;
    readonly minVersion: 'TLSv1.2';
    readonly servername: string;
  };
}

export function buildSmtpTransportConfig(
  configService: Pick<ConfigService, 'get'>,
): SmtpTransportConfig | null {
  const hostRaw =
    configService.get<string>('SMTP_HOST') ||
    (configService.get<string>('SMTP_PASS') ? 'smtp.hostinger.com' : undefined);
  const host = hostRaw?.trim();
  const user = (
    configService.get<string>('SMTP_USER') ||
    configService.get<string>('SMTP_FROM_EMAIL') ||
    'info@thankamevents.in'
  ).trim();
  const pass = configService.get<string>('SMTP_PASS');
  if (!host || !user || !pass) {
    return null;
  }

  const rawInsecureFlag = configService.get<string>('SMTP_TLS_REJECT_UNAUTHORIZED');
  if (rawInsecureFlag !== undefined && rawInsecureFlag.trim().toLowerCase() === 'false') {
    throw new Error(
      'Insecure SMTP TLS override is prohibited: certificate verification must remain enabled.',
    );
  }

  const rawPort = configService.get<string>('SMTP_PORT');
  const port = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : 465;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid SMTP_PORT value "${rawPort}".`);
  }

  const secure = port === 465;
  return {
    host,
    port,
    secure,
    ...(secure ? {} : { requireTLS: true }),
    auth: { user, pass },
    tls: {
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      servername: host,
    },
  };
}

@Injectable()
export class EmailNotificationService {
  private readonly logger = new Logger(EmailNotificationService.name);
  private smtpTransporter: nodemailer.Transporter | null = null;
  private smtpConfigError: string | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly msg91Service: Msg91Service,
  ) {
    this.initSmtp();
  }

  private initSmtp() {
    this.smtpConfigError = null;
    let smtpConfig: SmtpTransportConfig | null = null;
    try {
      smtpConfig = buildSmtpTransportConfig(this.configService);
    } catch (err) {
      this.smtpConfigError = sanitizeNotificationError(err);
      this.smtpTransporter = null;
      this.logger.error(`Invalid SMTP configuration: ${this.smtpConfigError}`);
      return;
    }

    if (smtpConfig) {
      try {
        this.smtpTransporter = nodemailer.createTransport(smtpConfig);
        this.logger.log(
          `SMTP transporter initialized with strict TLS verification (${smtpConfig.host}:${smtpConfig.port}, secure=${smtpConfig.secure})`,
        );
      } catch (err) {
        this.logger.error(`Failed to initialize SMTP transporter: ${sanitizeNotificationError(err)}`);
      }
    }
  }

  /**
   * Sends an email using MSG91 as the default primary provider,
   * falling back automatically to direct SMTP if MSG91 is unconfigured or fails.
   */
  async send(options: SendNotificationEmailOptions): Promise<{ success: boolean; method: string; error?: string }> {
    const fromEmail =
      this.configService.get<string>('MSG91_FROM_EMAIL') ??
      this.configService.get<string>('SMTP_FROM_EMAIL') ??
      'info@thankamevents.in';
    const fromName =
      this.configService.get<string>('MSG91_FROM_NAME') ??
      this.configService.get<string>('SMTP_FROM_NAME') ??
      'Thankam Events';

    let msg91Attempted = false;
    let msg91Error: string | undefined;

    // ── Strategy 1 (Default): MSG91 Email API ─────────────────────────────────
    const msg91AuthKey = this.configService.get<string>('MSG91_AUTH_KEY');
    const templateId =
      options.templateId ??
      this.configService.get<string>('MSG91_EMAIL_TEMPLATE_ID');

    if (msg91AuthKey) {
      msg91Attempted = true;
      try {
        await this.msg91Service.sendEmail({
          to: { name: options.toName, email: options.toEmail },
          subject: options.subject,
          html: options.htmlContent,
          templateId,
          variables: {
            name: options.toName,
            customer_name: options.toName,
            subject: options.subject,
            ...(options.variables || {}),
          },
          attachments: options.attachments?.map((att) => ({
            filename: att.filename,
            content: att.content,
            contentType: att.contentType,
          })),
        });

        this.logger.log(
          `Email dispatched via MSG91 (default) to ${maskEmailForLog(options.toEmail)}`,
        );
        return { success: true, method: 'MSG91' };
      } catch (error: any) {
        msg91Error = sanitizeNotificationError(error);
        this.logger.warn(
          `MSG91 email delivery failed for ${maskEmailForLog(options.toEmail)}: ${msg91Error}. Falling back to SMTP...`,
        );
      }
    } else {
      this.logger.log(
        `MSG91_AUTH_KEY not configured. Falling back to SMTP for ${maskEmailForLog(options.toEmail)}...`,
      );
    }

    // ── Strategy 2 (Fallback): Direct SMTP (Hostinger / Titan / Google / Custom) ─
    if (!this.smtpTransporter) {
      this.initSmtp();
    }

    if (this.smtpTransporter) {
      try {
        const smtpFromEmail =
          this.configService.get<string>('SMTP_FROM_EMAIL') ?? fromEmail;
        const smtpFromName =
          this.configService.get<string>('SMTP_FROM_NAME') ?? fromName;

        await this.smtpTransporter.sendMail({
          from: `"${smtpFromName}" <${smtpFromEmail}>`,
          to: `"${options.toName}" <${options.toEmail}>`,
          subject: options.subject,
          text: options.plainText || undefined,
          html: options.htmlContent,
          attachments: options.attachments?.map((att) => ({
            filename: att.filename,
            content: att.content,
            contentType: att.contentType || 'application/pdf',
          })),
        });

        this.logger.log(
          `Email dispatched via SMTP (fallback) to ${maskEmailForLog(options.toEmail)}`,
        );
        return { success: true, method: msg91Attempted ? 'SMTP (fallback)' : 'SMTP' };
      } catch (error: any) {
        const smtpError = sanitizeNotificationError(error);
        this.logger.error(`SMTP fallback delivery failed to ${maskEmailForLog(options.toEmail)}: ${smtpError}`);
        return {
          success: false,
          method: 'FAILED',
          error: `MSG91 failed (${msg91Error || 'Not configured'}) and SMTP fallback failed (${smtpError})`,
        };
      }
    }

    // ── Neither Provider Succeeded / Configured ──────────────────────────────
    this.logger.warn(
      `No email delivery provider succeeded for ${maskEmailForLog(options.toEmail)}. MSG91: ${msg91Error || 'Not configured'}. SMTP: Not configured.`,
    );

    return {
      success: false,
      method: 'NONE',
      error:
        msg91Error ||
        this.smtpConfigError ||
        'Neither MSG91 nor SMTP is configured in environment.',
    };
  }
}
