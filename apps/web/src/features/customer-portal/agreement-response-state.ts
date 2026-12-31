import type { CommercialPresentation } from '@/features/quotations/commercial-breakdown';

export interface PortalAgreementHtmlPayload {
  html: string;
  agreementId: string;
  commercialVersion: number;
  presentation?: CommercialPresentation;
}

export interface ViewedAgreementSnapshot {
  readonly quotationId: string;
  readonly agreementId: string;
  readonly commercialVersion: number;
  readonly html: string;
  readonly presentation?: CommercialPresentation;
}

export function createViewedAgreementSnapshot(
  quotationId: string,
  issued: Partial<PortalAgreementHtmlPayload> | null | undefined,
): ViewedAgreementSnapshot | null {
  if (
    !issued ||
    typeof quotationId !== 'string' ||
    !quotationId.trim() ||
    typeof issued.agreementId !== 'string' ||
    !issued.agreementId.trim() ||
    typeof issued.commercialVersion !== 'number' ||
    !Number.isInteger(issued.commercialVersion) ||
    issued.commercialVersion < 1 ||
    typeof issued.html !== 'string' ||
    !issued.html.length
  ) {
    return null;
  }

  return Object.freeze({
    quotationId,
    agreementId: issued.agreementId,
    commercialVersion: issued.commercialVersion,
    html: issued.html,
    presentation: issued.presentation,
  });
}

export function isCurrentSelectionResponse(
  requestSeq: number,
  currentSeq: number,
  requestQuotationId: string,
  activeQuotationId: string | null | undefined,
): boolean {
  return requestSeq === currentSeq && activeQuotationId === requestQuotationId;
}

export function buildAgreementAcceptSubmission(
  quotationId: string | null | undefined,
  reviewed: ViewedAgreementSnapshot | null,
): {
  quotationId: string;
  agreementId: string;
  commercialVersion: number;
} | null {
  if (
    !quotationId ||
    !reviewed ||
    reviewed.quotationId !== quotationId ||
    typeof reviewed.agreementId !== 'string' ||
    !reviewed.agreementId.trim() ||
    typeof reviewed.commercialVersion !== 'number' ||
    !Number.isInteger(reviewed.commercialVersion) ||
    reviewed.commercialVersion < 1
  ) {
    return null;
  }

  return {
    quotationId,
    agreementId: reviewed.agreementId,
    commercialVersion: reviewed.commercialVersion,
  };
}

export function buildAgreementRejectSubmission(
  quotationId: string | null | undefined,
  reviewed: ViewedAgreementSnapshot | null,
  reason: string,
): {
  quotationId: string;
  agreementId: string;
  commercialVersion: number;
  reason: string;
} | null {
  const base = buildAgreementAcceptSubmission(quotationId, reviewed);
  if (!base || typeof reason !== 'string') {
    return null;
  }
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    return null;
  }
  return {
    ...base,
    reason: trimmed,
  };
}

export function handleAgreementResponseConflict(
  prev: ViewedAgreementSnapshot | null,
  errorStatus: number | undefined,
): {
  clearedReviewed: ViewedAgreementSnapshot | null;
  isConflict: boolean;
  shouldRetryAutomatically: false;
} {
  if (errorStatus === 409) {
    return {
      clearedReviewed: null,
      isConflict: true,
      shouldRetryAutomatically: false,
    };
  }
  return {
    clearedReviewed: prev,
    isConflict: false,
    shouldRetryAutomatically: false,
  };
}
