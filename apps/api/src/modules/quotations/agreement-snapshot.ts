import { presentQuotation } from './quotation-presentation';
import { customerQuotation } from './customer-projection';

/** Capture plain data at issuance; presentation uses saved rows and amounts. */
export function makeAgreementSnapshot(quotation: Parameters<typeof presentQuotation>[0], company: unknown, agreementId: string, issuedAt: Date) {
  return JSON.parse(JSON.stringify({ schemaVersion: 1, agreementId, issuedAt, quotation: customerQuotation(quotation), company, presentation: presentQuotation(quotation) }));
}
