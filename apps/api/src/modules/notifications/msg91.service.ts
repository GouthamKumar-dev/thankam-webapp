import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateInternalCorrelationId,
  maskEmailForLog,
  maskOpaqueIdForLog,
  maskPhoneForLog,
  sanitizeNotificationError,
  summarizeProviderResponseForLog,
} from '../../common/utils/log-redaction.util';

export interface Msg91EmailRecipient {
  name: string;
  email: string;
}

export interface SendEmailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
}

export interface SendEmailOptions {
  to: Msg91EmailRecipient;
  subject: string;
  html?: string;
  templateId?: string;
  variables?: Record<string, any>;
  attachments?: SendEmailAttachment[];
}

@Injectable()
export class Msg91Service {
  private readonly logger = new Logger(Msg91Service.name);

  constructor(private readonly configService: ConfigService) {}

  // ─── MSG91 OTP Widget Platform (Server-Side) ─────────────────────────────────

  async sendWidgetOtp(
    phone: string,
    channel: string = '11',
  ): Promise<{ success: boolean; reqId?: string; error?: string }> {
    const authKey = this.configService.get<string>('MSG91_AUTH_KEY');
    const widgetId =
      this.configService.get<string>('MSG91_WIDGET_ID') ??
      this.configService.get<string>('MSG91_SMS_OTP_TEMPLATE_ID') ??
      '366978695162363839313732';

    if (!authKey || !widgetId) {
      this.logger.warn('MSG91 credentials not fully configured');
      return { success: false, error: 'MSG91 credentials not configured' };
    }

    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    const identifier = `91${cleanPhone}`;
    const correlationId = generateInternalCorrelationId();

    try {
      const res = await fetch(
        'https://control.msg91.com/api/v5/widget/sendOtp',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            widgetId,
            identifier,
          }),
        },
      );

      const raw = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(raw);
      } catch {
        /* non-JSON */
      }

      const maskedPhone = maskPhoneForLog(cleanPhone);
      this.logger.log(
        `MSG91 widget sendOtp response (corr=${correlationId}) for ${maskedPhone}: HTTP ${res.status} ${summarizeProviderResponseForLog(raw)}`,
      );

      if (res.ok && data.type === 'success' && data.message) {
        const reqId = String(data.message);

        // If WhatsApp was requested (channel '12'), trigger WhatsApp delivery immediately
        if (channel === '12') {
          const retryRes = await this.retryWidgetOtp(reqId, '12', correlationId);
          this.logger.log(
            `MSG91 widget immediate WhatsApp dispatch (corr=${correlationId}, providerRef=${maskOpaqueIdForLog(reqId)}) for ${maskedPhone}: success=${retryRes.success}`,
          );
        }

        return { success: true, reqId };
      }

      const errMsg = sanitizeNotificationError({ status: res.status });
      return { success: false, error: errMsg };
    } catch (error) {
      const safeErr = sanitizeNotificationError(error);
      this.logger.error(`Failed to call MSG91 widget sendOtp (corr=${correlationId}): ${safeErr}`);
      return {
        success: false,
        error: safeErr,
      };
    }
  }

  async retryWidgetOtp(
    reqId: string,
    channel?: string,
    correlationId?: string,
  ): Promise<{ success: boolean; error?: string }> {
    const authKey = this.configService.get<string>('MSG91_AUTH_KEY');
    const widgetId =
      this.configService.get<string>('MSG91_WIDGET_ID') ??
      this.configService.get<string>('MSG91_SMS_OTP_TEMPLATE_ID') ??
      '366978695162363839313732';

    if (!authKey || !widgetId || !reqId) {
      return { success: false, error: 'Missing parameters for retry' };
    }

    const corr = correlationId || generateInternalCorrelationId();
    try {
      const res = await fetch(
        'https://control.msg91.com/api/v5/widget/retryOtp',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            widgetId,
            reqId,
            retryChannel: channel || '11',
          }),
        },
      );

      const raw = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(raw);
      } catch {
        /* non-JSON */
      }

      this.logger.log(
        `MSG91 widget retryOtp response (corr=${corr}, providerRef=${maskOpaqueIdForLog(reqId)}): HTTP ${res.status} ${summarizeProviderResponseForLog(raw)}`,
      );
      if (res.ok && data.type === 'success') {
        return { success: true };
      }
      return { success: false, error: sanitizeNotificationError({ status: res.status }) };
    } catch (error) {
      const safeErr = sanitizeNotificationError(error);
      this.logger.error(`Failed to call MSG91 widget retryOtp (corr=${corr}): ${safeErr}`);
      return {
        success: false,
        error: safeErr,
      };
    }
  }

  async verifyWidgetOtp(reqId: string, otp: string): Promise<boolean> {
    const authKey = this.configService.get<string>('MSG91_AUTH_KEY');
    const widgetId =
      this.configService.get<string>('MSG91_WIDGET_ID') ??
      this.configService.get<string>('MSG91_SMS_OTP_TEMPLATE_ID') ??
      '366978695162363839313732';

    if (!authKey || !widgetId || !reqId || !otp) {
      return false;
    }

    const correlationId = generateInternalCorrelationId();
    try {
      const res = await fetch(
        'https://control.msg91.com/api/v5/widget/verifyOtp',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            widgetId,
            reqId,
            otp: String(otp).trim(),
          }),
        },
      );

      const raw = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(raw);
      } catch {
        /* non-JSON */
      }

      this.logger.log(
        `MSG91 widget verifyOtp response (corr=${correlationId}, providerRef=${maskOpaqueIdForLog(reqId)}): HTTP ${res.status} ${summarizeProviderResponseForLog(raw)}`,
      );
      return res.ok && data.type === 'success';
    } catch (error) {
      this.logger.error(`Failed to verify OTP with MSG91 widget (corr=${correlationId}): ${sanitizeNotificationError(error)}`);
      return false;
    }
  }

  // ─── Legacy Method for direct compatibility ──────────────────────────────────

  async sendOtp(phone: string, otp: string): Promise<void> {
    const res = await this.sendWidgetOtp(phone);
    if (!res.success) {
      this.logger.warn(`MSG91 OTP dispatch note: ${sanitizeNotificationError(res.error)}`);
    }
  }

  // ─── Transactional Email ─────────────────────────────────────────────────────

  private cachedTemplateId: string | null = 'thankam_notifications';

  async resolveTemplateId(requestedTemplateId?: string): Promise<string> {
    if (requestedTemplateId) return requestedTemplateId;
    const envTemplate = this.configService.get<string>('MSG91_EMAIL_TEMPLATE_ID');
    if (envTemplate) return envTemplate;
    return this.cachedTemplateId || 'thankam_notifications';
  }

  async sendEmail(opts: SendEmailOptions): Promise<void> {
    const authKey = this.configService.get<string>('MSG91_AUTH_KEY');
    const fromEmail =
      this.configService.get<string>('MSG91_FROM_EMAIL') ??
      this.configService.get<string>('SMTP_FROM_EMAIL') ??
      'info@thankamevents.in';
    const fromName =
      this.configService.get<string>('MSG91_FROM_NAME') ??
      this.configService.get<string>('SMTP_FROM_NAME') ??
      'Thankam Events';

    if (!authKey || !fromEmail) {
      this.logger.warn('MSG91 email credentials not configured');
      throw new InternalServerErrorException(
        'Email service is not configured. Please contact administrator.',
      );
    }

    const configuredDomain = this.configService.get<string>('MSG91_DOMAIN');
    const domain =
      configuredDomain ||
      (fromEmail.includes('@') ? fromEmail.split('@')[1] : 'thankamevents.in');
    const templateId =
      (await this.resolveTemplateId(opts.templateId)) || 'thankam_notifications';

    const payload: Record<string, any> = {
      recipients: [
        {
          to: [{ name: opts.to.name, email: opts.to.email }],
          variables: {
            name: opts.to.name,
            customer_name: opts.to.name,
            subject: opts.subject,
            body: opts.html || '',
            content: opts.html || '',
            message: opts.html || '',
            ...(opts.variables || {}),
          },
        },
      ],
      from: { name: fromName, email: fromEmail },
      domain,
      template_id: templateId,
    };

    if (opts.html && !templateId) {
      payload.body = {
        type: 'text/html',
        data: opts.html,
      };
    }

    if (opts.attachments && opts.attachments.length > 0) {
      payload.attachments = opts.attachments.map((att) => {
        const mime = att.contentType || 'application/pdf';
        const b64 = Buffer.isBuffer(att.content)
          ? att.content.toString('base64')
          : String(att.content);
        const dataUri = b64.startsWith('data:')
          ? b64
          : `data:${mime};base64,${b64}`;
        return {
          file: dataUri,
          fileName: att.filename,
        };
      });
    }

    const correlationId = generateInternalCorrelationId();
    try {
      const maskedRecipient = maskEmailForLog(opts.to.email);
      this.logger.log(
        `[MSG91] Dispatching email (corr=${correlationId}) to ${maskedRecipient} via template: ${templateId || 'NONE'}`,
      );

      const res = await fetch('https://control.msg91.com/api/v5/email/send', {
        method: 'POST',
        headers: {
          authkey: authKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const raw = await res.text();
      let data: { type?: string; message?: string; errors?: any } = {};
      try {
        data = JSON.parse(raw);
      } catch {
        /* non-JSON */
      }

      this.logger.log(
        `[MSG91] Email send response (corr=${correlationId}) for ${maskedRecipient}: HTTP ${res.status} — ${summarizeProviderResponseForLog(raw)}`,
      );

      if (!res.ok || data.type === 'error') {
        const error: Error & { statusCode?: number } = new Error(`MSG91 email request rejected (HTTP ${res.status})`);
        error.statusCode = res.status;
        throw error;
      }

      this.logger.log(`Email sent (corr=${correlationId}) to ${maskedRecipient}`);
    } catch (error) {
      const safeErr = sanitizeNotificationError(error);
      this.logger.error(`Failed to send email (corr=${correlationId}) to ${maskEmailForLog(opts.to.email)}: ${safeErr}`);
      throw new InternalServerErrorException(
        safeErr || 'Failed to send email.',
      );
    }
  }

  // ─── Widget Access Token Verification ────────────────────────────────────────

  async verifyWidgetAccessToken(accessToken: string): Promise<boolean> {
    const authKey = this.configService.get<string>('MSG91_AUTH_KEY');
    if (!authKey || !accessToken) return false;

    try {
      const res = await fetch(
        'https://control.msg91.com/api/v5/widget/verifyAccessToken',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            'access-token': accessToken,
          }),
        },
      );

      const raw = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(raw);
      } catch {
        /* non-JSON */
      }

      this.logger.log(
        `MSG91 verifyAccessToken response: HTTP ${res.status} ${summarizeProviderResponseForLog(raw)}`,
      );
      return (
        res.ok &&
        (data.type === 'success' ||
          data.status === 'success' ||
          data.message === 'Token verified successfully' ||
          Boolean(data.message && /^\d+$/.test(String(data.message))))
      );
    } catch (error) {
      this.logger.error(
        `Failed to verify MSG91 widget access token: ${sanitizeNotificationError(error)}`,
      );
      return false;
    }
  }
}
