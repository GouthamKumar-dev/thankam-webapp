import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertStructuredProjection,
  assertValidLogoDataUri,
  type DocumentBranding,
} from './quotation-document-tokens';
import type {
  CustomerCommercialRow,
  CustomerPresentationEntry,
  CustomerPresentationSection,
  CustomerQuotationPresentationV1,
  CustomerReferenceImage,
  CustomerServiceDetails,
} from './quotation-customer-presentation';
import {
  AgreementIntegrityError,
  assertSafeStoredJson,
  CANONICAL_JSON_V1,
  canonicalSerialize,
  isValidSha256Hex,
  sha256Utf8,
  SNAPSHOT_HASH_ALGORITHM,
} from './agreement-snapshot-integrity';

export const AGREEMENT_SNAPSHOT_SCHEMA_VERSION_V2 = 2 as const;
export const MAX_AGREEMENT_SECTIONS = 500;
export const MAX_AGREEMENT_ENTRIES = 5000;
export const MAX_AGREEMENT_SERVICE_ITEMS = 500;
export const MAX_AGREEMENT_ENVELOPE_BYTES = 8 * 1024 * 1024;

export type ContextVerificationStatus = 'NOT_CHECKED' | 'PARTIALLY_VERIFIED' | 'VERIFIED';
export type FieldVerificationState = 'MATCHED' | 'NOT_SUPPLIED' | 'UNAVAILABLE_HISTORICAL';

export interface RevisionContextVerificationResult {
  readonly status: ContextVerificationStatus;
  readonly fields: {
    readonly agreementId: FieldVerificationState;
    readonly quotationId: FieldVerificationState;
    readonly commercialVersion: FieldVerificationState;
    readonly issuedAt: FieldVerificationState;
  };
}

export interface AgreementIdentityV1 {
  readonly agreementId: string;
  readonly quotationId: string;
  readonly quotationReference: string;
  readonly commercialVersion: number;
  readonly issuedAt: string;
}

export interface FrozenAgreementBrandingV1 {
  readonly name: string;
  readonly legalName: string | null;
  readonly tagline: string | null;
  readonly website: string | null;
  readonly contact: string | null;
  readonly altContact: string | null;
  readonly email: string | null;
  readonly address: string | null;
  readonly gstNumber: string | null;
  readonly logoDataUri: string | null;
}

export type AgreementTermsSource =
  | 'SAVED_QUOTATION_TERMS'
  | 'EXPLICIT_APPROVED_TERMS'
  | 'EXPLICIT_NONE';

export interface AgreementApplicableTermsV1 {
  readonly schemaVersion: 1;
  readonly source: AgreementTermsSource;
  readonly content: string;
}

export type PaymentPolicyMode = 'COMPANY_DEFAULT' | 'CUSTOM';

export type PaymentTermsEvaluationStatus =
  | 'EMPTY'
  | 'GENERAL_ONLY'
  | 'VALID'
  | 'AMBIGUOUS_OR_INCOMPLETE';

export interface PaymentTermsEvaluation {
  readonly status: PaymentTermsEvaluationStatus;
  readonly reason: string | null;
}

export interface PaymentTermsEvaluationOptions {
  readonly quotationTotal?: number | string | { toString(): string } | null;
}

const UNRESOLVED_DEFERRAL_PATTERN =
  /\b(?:to\s+be\s+(?:decided|discussed|agreed|finalized|confirmed|determined|worked\s+out|advised|communicated)|will\s+be\s+(?:decided|discussed|agreed|finalized|confirmed|communicated|informed)|discussed\s+later|decided\s+later|confirmed\s+later|agreed\s+later|finalized\s+later|at\s+a\s+later\s+(?:date|stage|time)|pending\s+(?:confirmation|approval|discussion|finalization)|subject\s+to\s+(?:discussion|agreement|mutual\s+consent|confirmation)|tbd|tba|must\s+be\s+coordinated|to\s+be\s+coordinated|as\s+discussed\s+later|unspecified|not\s+specified|to\s+be\s+specified|unresolved|unscheduled|to\s+be\s+fixed)\b/i;

const PAYMENT_NEGATION_OR_CONTRADICTION_PATTERN =
  /\b(?:(?:not|never|no|neither|nor|without|zero|nil|nothing|non[-\s]?payable|nonpayable)(?:\s+[a-z0-9₹.,%+-]+){0,3}\s+(?:be\s+)?(?:payable|paid|due|required|collectible|collected|charged|applicable)|(?:is|are|be|will|shall|should|must|can|may)(?:\s+[a-z0-9₹.,%+-]+){0,2}\s+(?:not|never)\s+(?:be\s+)?(?:payable|paid|due|required|collectible|collected|applicable)|(?:not|no|never|without|zero|nil)\s+(?:any\s+)?(?:advance|payment|installment|installments|deposit|settlement|remaining\s+balance)|need\s+not(?:\s+be)?\s+(?:paid|payable)|do(?:es)?\s+not\s+(?:need\s+to\s+|have\s+to\s+)?pay|waiv(?:e|ed|ing)|exempt(?:ed)?\s+from\s+payment|forgon?e?|optional(?:\s+(?:advance|payment|installment|balance))?|discretionary|at\s+(?:customer|client|host)(?:'s)?\s+discretion|only\s+if\s+(?:satisfied|happy)|subject\s+to\s+satisfaction|negotiable|flexible|instead\s+of|rather\s+than|in\s+lieu\s+of|excluding\s+(?:the\s+)?(?:advance|payment|balance|installment)|except\s+(?:the\s+)?(?:advance|payment|balance|installment))\b/i;

const PAYMENT_APPROX_OR_RANGE_PATTERN =
  /\b(?:approx(?:imately)?|around|roughly|about|up\s+to|minimum\s+of|maximum\s+of|at\s+least|at\s+most)\b/i;

const PAYMENT_DISJUNCTIVE_OR_PATTERN =
  /(?:\b\d+(?:\.\d+)?\s*%|\b(?:rs\.?|inr)\s*[\d,]+|₹\s*[\d,]+|\b(?:full\s+payment|remaining(?:\s+balance|\s+amount)?)\b)[^.;]*\bor\b[^.;]*(?:\b\d+(?:\.\d+)?\s*%|\b(?:rs\.?|inr)\s*[\d,]+|₹\s*[\d,]+|\b(?:full\s+payment|remaining(?:\s+balance|\s+amount)?|upon|on\s+(?:booking|confirmation|event|completion))\b)/i;

const PAYMENT_INTENT_PATTERN =
  /\b(?:payment|payments|installment|installments|advance(?!\s+(?:notice|intimation|warning)\b)|deposit|settlement|payable|balance\s+(?:due|payable|amount)|milestone|milestones|booking\s+(?:fee|amount)|fee\s+schedule|amount\s+due)\b/i;

const CONCRETE_PAYMENT_TIMING_PATTERN =
  /\b(?:(?:on|upon|at|before|prior\s+to|by|within)\s+(?:the\s+)?(?:booking|confirmation|signing|contract\s+signing|event(?:\s+date)?(?:\s+morning|\s+evening|\s+day)?|function|completion|delivery|setup(?:\s+completion)?|arrival|invoice(?:\s+presentation|\s+date)?|\d+\s*(?:days?|hours?|hrs?|weeks?))|\d+\s*(?:days?|hours?|hrs?|weeks?)\s+(?:prior(?:\s+to)?|before|after|from)\b|(?:post|after)\s+(?:the\s+)?(?:event|function|completion)\b|booking\s+advance|net\s+\d+\s+days)\b/i;

const REMAINING_BALANCE_CLAUSE_PATTERN =
  /\b(?:remaining(?:\s+balance|\s+amount)?|balance(?:\s+(?:amount|due|payable|settlement))?|rest\s+of(?:\s+the)?\s+(?:amount|payment|balance))\b/i;

const FULL_PAYMENT_CLAUSE_PATTERN =
  /\b(?:full|100%|100\s*%|entire|complete)\s+(?:payment|amount|settlement|fee|balance)\b/i;

function stripNonPaymentPercentagesAndAmounts(clause: string): string {
  let out = clause
    .replace(
      /[+-]?\d+(?:\.\d+)?\s*%\s+(?:(?:early[- ]?bird|seasonal|package|special|corporate|group|loyalty|cash|total|extra|additional|minimum|maximum|guaranteed|late(?:\s+payment)?)\s+){0,2}(?:discounts?|rebates?|concessions?|waivers?|off|gst|cgst|sgst|igst|vat|cess|tax(?:es)?|tds|cancellation(?:\s+(?:fee|fees|charge|charges))?|forfeiture|penalt(?:y|ies)|late\s+(?:fee|interest)|interest|surcharge|service\s+charge|gratuity|tip|buffer|wastage|variance|tolerance|attendance|guest\s+(?:count|variance|tolerance)|extra\s+guests?)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:discounts?|rebates?|concessions?|waivers?|gst|cgst|sgst|igst|vat|cess|tax(?:es)?|tds|cancellation(?:\s+(?:fee|fees|charge|charges))?|forfeiture|penalt(?:y|ies)|late(?:\s+payment)?\s+(?:fee|fees|interest|penalty|charge|charges)|interest|surcharge|service\s+charge|gratuity|buffer|wastage|variance|tolerance|attendance|minimum\s+guarantee)\s+(?:of|at|is|are|@|:)?\s*[+-]?\d+(?:\.\d+)?\s*%/gi,
      ' ',
    )
    .replace(
      /(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,4})?\s+(?:(?:early[- ]?bird|seasonal|package|special|corporate|group|loyalty|cash|extra|additional|late(?:\s+payment)?)\s+){0,2}(?:discounts?|rebates?|concessions?|waivers?|off|gst|tax(?:es)?|surcharge|penalt(?:y|ies)|late\s+(?:fee|charge)|cancellation(?:\s+(?:fee|charge))?|overtime|per\s+(?:plate|guest|hour|hr)|\/\s*hr)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:discounts?|rebates?|concessions?|waivers?|surcharge|penalt(?:y|ies)|late(?:\s+payment)?\s+(?:fee|fees|charge|charges)|cancellation(?:\s+(?:fee|fees|charge|charges))?|overtime(?:\s+(?:charge|fee|rate))?)\s+(?:of|at|is|are|:)?\s*(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,4})?/gi,
      ' ',
    );

  if (
    /\b(?:discounts?|rebates?|concessions?|gst|cgst|sgst|igst|vat|tax(?:es)?|cancellation|forfeit(?:ed|ure)?|penalt(?:y|ies)|late\s+payment\s+(?:fee|interest|charge|penalty)|surcharge|overtime|buffer|wastage|variance|tolerance)\b/i.test(
      out,
    ) &&
    !/\b(?:advance(?!\s+(?:notice|intimation|warning)\b)|installment|installments|milestone|milestones|remaining(?:\s+balance|\s+amount)?|full\s+payment)\b/i.test(
      out,
    )
  ) {
    out = out
      .replace(/[+-]?\d+(?:\.\d+)?\s*%/g, ' ')
      .replace(/(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,4})?/gi, ' ')
      .replace(/[\d,]+(?:\.\d{1,4})?\s*(?:rs\.?|inr|₹)\b/gi, ' ');
  }

  return out.replace(/\s+/g, ' ').trim();
}

function parseDecimalToScaledInt(raw: string, scaleDigits: number): bigint | null {
  const cleaned = raw.replace(/,/g, '').trim();
  const match = cleaned.match(/^([+-]?\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  if (cleaned.startsWith('-')) return null;
  const intPart = match[1].replace(/^\+/, '');
  const fracRaw = match[2] ?? '';
  if (fracRaw.length > scaleDigits) return null;
  const fracPadded = fracRaw.padEnd(scaleDigits, '0');
  return BigInt(intPart + fracPadded);
}

function parseQuotationTotalToPaise(value: unknown): { provided: boolean; valid: boolean; paise: bigint | null } {
  if (value === undefined || value === null || value === '') {
    return { provided: false, valid: true, paise: null };
  }
  const str = typeof value === 'number' ? String(value) : typeof value === 'object' && value !== null && 'toString' in value ? String((value as any).toString()) : String(value);
  const paise = parseDecimalToScaledInt(str, 2);
  if (paise === null || paise < 0n) {
    return { provided: true, valid: false, paise: null };
  }
  return { provided: true, valid: true, paise };
}

function extractAmountsAndPercentages(clause: string): {
  percentsBps: bigint[];
  fixedPaise: bigint[];
  hasNegativeOrInvalidNumber: boolean;
} {
  const percentsBps: bigint[] = [];
  const fixedPaise: bigint[] = [];
  let hasNegativeOrInvalidNumber = false;

  if (/(?:-\s*\d+(?:\.\d+)?\s*%|\b-\s*(?:rs\.?|inr|₹)\s*[\d,]+|(?:rs\.?|inr|₹)\s*-\s*[\d,]+)/i.test(clause)) {
    hasNegativeOrInvalidNumber = true;
  }

  for (const m of clause.matchAll(/([+-]?\d+(?:\.\d+)?)\s*%/g)) {
    const bps = parseDecimalToScaledInt(m[1], 2);
    if (bps === null) {
      hasNegativeOrInvalidNumber = true;
    } else {
      percentsBps.push(bps);
    }
  }

  for (const m of clause.matchAll(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,4})?)/gi)) {
    const paise = parseDecimalToScaledInt(m[1], 2);
    if (paise === null) {
      hasNegativeOrInvalidNumber = true;
    } else {
      fixedPaise.push(paise);
    }
  }

  for (const m of clause.matchAll(/([\d,]+(?:\.\d{1,4})?)\s*(?:rs\.?|inr|₹)\b/gi)) {
    const paise = parseDecimalToScaledInt(m[1], 2);
    if (paise === null) {
      hasNegativeOrInvalidNumber = true;
    } else {
      fixedPaise.push(paise);
    }
  }

  return { percentsBps, fixedPaise, hasNegativeOrInvalidNumber };
}

/**
 * Classifies free-form terms into EMPTY, GENERAL_ONLY, VALID custom/default payment schedule,
 * or AMBIGUOUS_OR_INCOMPLETE (deferrals, unscheduled milestones, incomplete allocations, overpayment, or invalid numbers).
 */
export function evaluatePaymentTerms(
  text: string | null | undefined,
  options?: PaymentTermsEvaluationOptions,
): PaymentTermsEvaluation {
  if (typeof text !== 'string') {
    return { status: 'EMPTY', reason: null };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { status: 'EMPTY', reason: null };
  }

  const totalParsed = parseQuotationTotalToPaise(options?.quotationTotal);
  if (!totalParsed.valid) {
    return {
      status: 'AMBIGUOUS_OR_INCOMPLETE',
      reason: 'Quotation grand total is invalid and cannot be reconciled against payment obligations.',
    };
  }

  const sentences = trimmed
    .split(/[\n;]+|(?<!\b(?:Rs|Re|No|St|Mr|Mrs|Ms|Dr|vs|approx))\.(?=\s|$)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  let totalPctBps = 0n;
  let totalFixedPaise = 0n;
  let remainingBalanceClauseCount = 0;
  let fullPaymentClauseCount = 0;
  let paymentScheduleCount = 0;

  for (const sentence of sentences) {
    const sanitizedSentence = stripNonPaymentPercentagesAndAmounts(sentence);
    const hasPaymentIntent =
      PAYMENT_INTENT_PATTERN.test(sanitizedSentence) ||
      /\d+\s*%/.test(sanitizedSentence) ||
      /(?:rs\.?|inr|₹)\s*[\d,]+/i.test(sanitizedSentence);
    if (!hasPaymentIntent) {
      continue;
    }

    if (UNRESOLVED_DEFERRAL_PATTERN.test(sanitizedSentence)) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Payment terms contain an unresolved, unspecified, or deferred obligation ("${sentence}"). Define complete exact payment obligations and timing or switch to Company Default.`,
      };
    }

    if (
      PAYMENT_NEGATION_OR_CONTRADICTION_PATTERN.test(sanitizedSentence) ||
      PAYMENT_DISJUNCTIVE_OR_PATTERN.test(sanitizedSentence)
    ) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Payment terms contain a negated, waived, optional, disjunctive, or contradictory payment obligation ("${sentence}"). Define only positive, binding payment milestones totalling 100% or the exact quotation total.`,
      };
    }

    // Split multi-milestone sentences on ", " (preserving "Rs. 50,000" since commas inside numbers lack a trailing space) or " and ".
    const subClauses = sentence
      .split(/,\s+(?=[A-Za-z0-9₹])|\s+\band\b\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const sentenceHasTiming = CONCRETE_PAYMENT_TIMING_PATTERN.test(sentence);

    for (const sub of subClauses) {
      const sanitizedSub = stripNonPaymentPercentagesAndAmounts(sub);
      if (!sanitizedSub) {
        continue;
      }

      const subIntent =
        PAYMENT_INTENT_PATTERN.test(sanitizedSub) ||
        /\d+\s*%/.test(sanitizedSub) ||
        /(?:rs\.?|inr|₹)\s*[\d,]+/i.test(sanitizedSub) ||
        REMAINING_BALANCE_CLAUSE_PATTERN.test(sanitizedSub);
      if (!subIntent) {
        continue;
      }

      if (UNRESOLVED_DEFERRAL_PATTERN.test(sanitizedSub)) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment clause contains an unresolved or unspecified obligation ("${sub}").`,
        };
      }

      if (
        PAYMENT_NEGATION_OR_CONTRADICTION_PATTERN.test(sanitizedSub) ||
        PAYMENT_DISJUNCTIVE_OR_PATTERN.test(sanitizedSub)
      ) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment clause "${sub}" contains a negated, waived, optional, disjunctive, or contradictory payment obligation.`,
        };
      }

      const { percentsBps, fixedPaise, hasNegativeOrInvalidNumber } = extractAmountsAndPercentages(sanitizedSub);
      if (
        (percentsBps.length > 0 || fixedPaise.length > 0) &&
        PAYMENT_APPROX_OR_RANGE_PATTERN.test(sanitizedSub)
      ) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment milestone "${sub}" uses an approximate or open-ended amount/percentage modifier; specify exact binding payment obligations.`,
        };
      }
      const hasFullClause = FULL_PAYMENT_CLAUSE_PATTERN.test(sanitizedSub);
      const hasRemainingClause = REMAINING_BALANCE_CLAUSE_PATTERN.test(sanitizedSub);

      // If non-payment terms (e.g., cancellation penalty / discount / GST) were stripped and no installment figure or settlement clause remains, ignore this clause.
      if (
        sanitizedSub !== sub &&
        percentsBps.length === 0 &&
        fixedPaise.length === 0 &&
        !hasNegativeOrInvalidNumber &&
        !hasFullClause &&
        !hasRemainingClause
      ) {
        continue;
      }

      const subTiming =
        CONCRETE_PAYMENT_TIMING_PATTERN.test(sub) || (subClauses.length === 1 && sentenceHasTiming);
      if (!subTiming) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment milestone "${sub}" is missing concrete payment timing or trigger (e.g. on confirmation, X days prior, event morning, completion).`,
        };
      }

      if (hasNegativeOrInvalidNumber) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment milestone "${sub}" contains an invalid, negative, or unsupported decimal obligation.`,
        };
      }

      const subPctZeroOrOver = percentsBps.some((p) => p <= 0n || p > 10000n);
      const subFixedZeroOrLess = fixedPaise.some((a) => a <= 0n);
      if (subPctZeroOrOver || subFixedZeroOrLess) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment milestone "${sub}" must specify positive percentages (<= 100%) or positive INR amounts.`,
        };
      }

      if (percentsBps.length > 0 || fixedPaise.length > 0) {
        if (hasFullClause) {
          if (
            fixedPaise.length > 0 ||
            percentsBps.length > 1 ||
            percentsBps.some((p) => p !== 10000n) ||
            /\bremaining\b/i.test(sanitizedSub)
          ) {
            return {
              status: 'AMBIGUOUS_OR_INCOMPLETE',
              reason: `Payment clause "${sub}" mixes contradictory full-payment and partial obligations.`,
            };
          }
          fullPaymentClauseCount++;
        }
        for (const p of percentsBps) totalPctBps += p;
        for (const a of fixedPaise) totalFixedPaise += a;
        paymentScheduleCount++;
      } else if (hasFullClause) {
        if (/\bremaining\b/i.test(sanitizedSub)) {
          return {
            status: 'AMBIGUOUS_OR_INCOMPLETE',
            reason: `Payment clause "${sub}" mixes contradictory full-payment and remaining-balance obligations.`,
          };
        }
        fullPaymentClauseCount++;
        paymentScheduleCount++;
      } else if (hasRemainingClause) {
        remainingBalanceClauseCount++;
        paymentScheduleCount++;
      } else {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment clause "${sub}" does not specify a concrete percentage, INR amount, or clear settlement schedule.`,
        };
      }

      if (fullPaymentClauseCount > 1) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: 'Payment terms contain duplicate or conflicting full-payment clauses.',
        };
      }
      if (remainingBalanceClauseCount > 1) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: 'Payment terms contain duplicate or conflicting remaining-balance clauses.',
        };
      }
    }
  }

  if (paymentScheduleCount === 0) {
    return { status: 'GENERAL_ONLY', reason: null };
  }

  const hasExplicitFullPayment = fullPaymentClauseCount > 0;
  const hasRemainingBalance = remainingBalanceClauseCount > 0;

  if (hasExplicitFullPayment) {
    if (
      paymentScheduleCount > 1 ||
      totalFixedPaise > 0n ||
      hasRemainingBalance ||
      (totalPctBps > 0n && totalPctBps !== 10000n)
    ) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: 'Full-payment clause cannot be combined with additional percentages, balances, or duplicate settlement clauses.',
      };
    }
    return { status: 'VALID', reason: null };
  }

  if (hasRemainingBalance && totalPctBps === 0n && totalFixedPaise === 0n) {
    return {
      status: 'AMBIGUOUS_OR_INCOMPLETE',
      reason: 'Remaining-balance clause requires an initial advance/milestone amount or percentage so the total payment schedule is complete.',
    };
  }

  // Case 1: Percentage-only schedule (with or without explicit remaining balance)
  if (totalFixedPaise === 0n) {
    if (hasRemainingBalance) {
      if (totalPctBps >= 10000n) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Payment percentages total ${(Number(totalPctBps) / 100).toFixed(2).replace(/\.00$/, '')}% while also declaring a remaining balance, exceeding 100%.`,
        };
      }
      return { status: 'VALID', reason: null };
    }
    if (totalPctBps > 10000n) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Payment percentages total ${(Number(totalPctBps) / 100).toFixed(2).replace(/\.00$/, '')}%, which exceeds 100% of the agreement total.`,
      };
    }
    if (totalPctBps < 10000n) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Payment percentages total ${(Number(totalPctBps) / 100).toFixed(2).replace(/\.00$/, '')}% and are incomplete; allocations must equal 100% or explicitly include a remaining-balance milestone.`,
      };
    }
    return { status: 'VALID', reason: null };
  }

  // Case 2: Fixed INR or Mixed (% + Fixed INR) schedule
  if (totalPctBps > 10000n || (totalPctBps === 10000n && (totalFixedPaise > 0n || hasRemainingBalance))) {
    return {
      status: 'AMBIGUOUS_OR_INCOMPLETE',
      reason: 'Combined percentage and INR payment obligations exceed 100% of the quotation total.',
    };
  }

  if (totalParsed.provided && totalParsed.paise !== null) {
    const totalPaise = totalParsed.paise;
    if (totalPaise === 0n && totalFixedPaise > 0n) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: 'Fixed INR payment obligations exceed the ₹0.00 quotation total.',
      };
    }
    const pctCoveredPaise =
      totalPctBps > 0n ? (totalPaise * totalPctBps + 5000n) / 10000n : 0n;
    const allocatedPaise = totalFixedPaise + pctCoveredPaise;

    if (hasRemainingBalance) {
      if (allocatedPaise >= totalPaise) {
        return {
          status: 'AMBIGUOUS_OR_INCOMPLETE',
          reason: `Fixed/percentage installments (₹${(Number(allocatedPaise) / 100).toFixed(2)}) leave no remaining balance against quotation total ₹${(Number(totalPaise) / 100).toFixed(2)}.`,
        };
      }
      return { status: 'VALID', reason: null };
    }

    const diff = allocatedPaise > totalPaise ? allocatedPaise - totalPaise : totalPaise - allocatedPaise;
    const maxRoundingTolerance = totalPctBps > 0n ? 1n : 0n;
    if (allocatedPaise > totalPaise + maxRoundingTolerance) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Allocated payment obligations (₹${(Number(allocatedPaise) / 100).toFixed(2)}) exceed quotation total ₹${(Number(totalPaise) / 100).toFixed(2)}.`,
      };
    }
    if (diff > maxRoundingTolerance) {
      return {
        status: 'AMBIGUOUS_OR_INCOMPLETE',
        reason: `Allocated payment obligations (₹${(Number(allocatedPaise) / 100).toFixed(2)}) do not cover quotation total ₹${(Number(totalPaise) / 100).toFixed(2)}; add the remaining amount or a remaining-balance milestone.`,
      };
    }
    return { status: 'VALID', reason: null };
  }

  // No quotationTotal provided (standalone template/preview): fixed INR without remaining balance cannot be reconciled unless paired with remaining balance
  if (!hasRemainingBalance) {
    return {
      status: 'AMBIGUOUS_OR_INCOMPLETE',
      reason: 'Fixed INR payment schedules without a remaining-balance milestone must be validated against the quotation total.',
    };
  }
  return { status: 'VALID', reason: null };
}

/**
 * Returns true only when `text` contains complete, numerically consistent, non-deferred payment obligations and timing.
 */
export function hasApplicablePaymentTerms(
  text: string | null | undefined,
  options?: PaymentTermsEvaluationOptions,
): boolean {
  return evaluatePaymentTerms(text, options).status === 'VALID';
}

/**
 * Single authoritative resolver for agreement and payment terms.
 * Precedence & safety:
 * 1. Explicit paymentPolicyMode === 'CUSTOM': requires complete reconciled custom payment obligations (no silent fallback).
 * 2. Explicit paymentPolicyMode === 'COMPANY_DEFAULT': applies valid configured company default while preserving general conditions (rejects conflicting/incomplete payment text).
 * 3. Unset paymentPolicyMode (legacy/API callers): accepts valid reconciled quotation payment terms; rejects incomplete/ambiguous/overpaid payment attempts without silent fallback; falls back to valid company default only for empty or general-only conditions.
 */
export function resolveApplicableAgreementTerms(
  quotation: { terms?: string | null; paymentPolicyMode?: string | null; grandTotal?: number | string | { toString(): string } | null },
  company?: { defaultTerms?: string | null } | null,
  options?: { failClosedOnMissing?: boolean; quotationTotal?: number | string | { toString(): string } | null },
): AgreementApplicableTermsV1 {
  const rawQuoteTerms = typeof quotation?.terms === 'string' ? quotation.terms : '';
  const trimmedQuoteTerms = rawQuoteTerms.trim();
  const rawCompanyTerms = typeof company?.defaultTerms === 'string' ? company.defaultTerms.trim() : '';
  const policyMode =
    quotation?.paymentPolicyMode === 'COMPANY_DEFAULT' || quotation?.paymentPolicyMode === 'CUSTOM'
      ? quotation.paymentPolicyMode
      : null;

  const effectiveTotal = options?.quotationTotal ?? quotation?.grandTotal ?? null;
  const quoteEval = evaluatePaymentTerms(rawQuoteTerms, { quotationTotal: effectiveTotal });
  const companyEval = evaluatePaymentTerms(rawCompanyTerms, { quotationTotal: effectiveTotal });

  const failOrEmpty = (message: string): AgreementApplicableTermsV1 => {
    if (options?.failClosedOnMissing) {
      throw new BadRequestException(message);
    }
    return {
      schemaVersion: 1,
      source: 'EXPLICIT_NONE',
      content: '',
    };
  };

  if (policyMode === 'CUSTOM') {
    if (quoteEval.status !== 'VALID') {
      return failOrEmpty(
        quoteEval.reason ??
          'Custom payment policy requires complete quotation-specific payment obligations and timing; incomplete custom terms cannot fall back to company defaults automatically.',
      );
    }
    return {
      schemaVersion: 1,
      source: 'SAVED_QUOTATION_TERMS',
      content: rawQuoteTerms,
    };
  }

  if (policyMode === 'COMPANY_DEFAULT') {
    if (quoteEval.status === 'VALID' || quoteEval.status === 'AMBIGUOUS_OR_INCOMPLETE') {
      return failOrEmpty(
        'Quotation terms contain custom or incomplete payment wording while Company Default policy is selected. Remove custom/ambiguous payment wording or switch to Custom Payment Terms.',
      );
    }
    if (companyEval.status !== 'VALID') {
      return failOrEmpty(
        companyEval.reason ??
          'Configured company default payment terms are missing or invalid. Configure valid default payment terms or define custom payment terms on this quotation.',
      );
    }
    const content =
      trimmedQuoteTerms.length > 0
        ? `Payment Terms:\n${rawCompanyTerms}\n\nContractual & Event Terms:\n${trimmedQuoteTerms}`
        : rawCompanyTerms;
    return {
      schemaVersion: 1,
      source: 'EXPLICIT_APPROVED_TERMS',
      content,
    };
  }

  if (quoteEval.status === 'VALID') {
    return {
      schemaVersion: 1,
      source: 'SAVED_QUOTATION_TERMS',
      content: rawQuoteTerms,
    };
  }

  if (quoteEval.status === 'AMBIGUOUS_OR_INCOMPLETE') {
    return failOrEmpty(
      quoteEval.reason ??
        'Payment terms appear incomplete or ambiguous. Complete the custom payment obligations and timing, or explicitly confirm switching to the company default schedule.',
    );
  }

  if (companyEval.status === 'VALID') {
    const content =
      trimmedQuoteTerms.length > 0
        ? `Payment Terms:\n${rawCompanyTerms}\n\nContractual & Event Terms:\n${trimmedQuoteTerms}`
        : rawCompanyTerms;
    return {
      schemaVersion: 1,
      source: 'EXPLICIT_APPROVED_TERMS',
      content,
    };
  }

  return failOrEmpty(
    'Cannot issue agreement without applicable payment terms. Define quotation-specific payment terms or configure company default payment terms.',
  );
}

export interface AgreementSnapshotPayloadV2 {
  readonly identity: AgreementIdentityV1;
  readonly presentation: CustomerQuotationPresentationV1;
  readonly branding: FrozenAgreementBrandingV1;
  readonly applicableTerms: AgreementApplicableTermsV1;
}

export interface AgreementSnapshotIntegrityV2 {
  readonly algorithm: typeof SNAPSHOT_HASH_ALGORITHM;
  readonly canonicalization: typeof CANONICAL_JSON_V1;
  readonly payloadSha256: string;
}

export interface AgreementSnapshotEnvelopeV2 {
  readonly schemaVersion: typeof AGREEMENT_SNAPSHOT_SCHEMA_VERSION_V2;
  readonly payload: AgreementSnapshotPayloadV2;
  readonly integrity: AgreementSnapshotIntegrityV2;
}

export interface AgreementRevisionContext {
  readonly agreementId?: string;
  readonly quotationId?: string;
  readonly commercialVersion?: number;
  readonly issuedAt?: Date | string;
}

export interface VerifiedAgreementSnapshotV2 {
  readonly schemaVersion: 2;
  readonly integrityStatus: 'SNAPSHOT_CHECKSUM_VERIFIED';
  readonly contextVerification: RevisionContextVerificationResult;
  readonly contextVerified: boolean;
  readonly payload: AgreementSnapshotPayloadV2;
  readonly integrity: AgreementSnapshotIntegrityV2;
}

export interface AgreementPresentationV1 {
  readonly schemaVersion: 1;
  readonly documentType: 'AGREEMENT';
  readonly identity: AgreementIdentityV1;
  readonly presentation: CustomerQuotationPresentationV1;
  readonly branding: FrozenAgreementBrandingV1;
  readonly applicableTerms: AgreementApplicableTermsV1;
}

export interface CreateAgreementSnapshotV2Input {
  readonly identity: {
    readonly agreementId: string;
    readonly quotationId: string;
    readonly quotationReference: string;
    readonly commercialVersion: number;
    readonly issuedAt: Date | string;
  };
  readonly presentation: CustomerQuotationPresentationV1;
  readonly branding: DocumentBranding | FrozenAgreementBrandingV1;
  readonly applicableTerms: {
    readonly schemaVersion: 1;
    readonly source: AgreementTermsSource;
    readonly content: string;
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertExactKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  code: AgreementIntegrityError['code'],
  label: string,
): void {
  const allowedSet = new Set(allowed);
  for (const k of Object.keys(obj)) {
    if (!allowedSet.has(k)) {
      throw new AgreementIntegrityError(code, `Unexpected field "${k}" in ${label}`);
    }
  }
}

function assertRequiredKeys(
  obj: Record<string, unknown>,
  required: readonly string[],
  code: AgreementIntegrityError['code'],
  label: string,
): void {
  for (const k of required) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) {
      throw new AgreementIntegrityError(code, `Missing required field "${k}" in ${label}`);
    }
  }
}

function reqNonEmptyString(
  val: unknown,
  code: AgreementIntegrityError['code'],
  label: string,
  maxLen = 500,
): string {
  if (typeof val !== 'string' || !val.trim() || val.length > maxLen) {
    throw new AgreementIntegrityError(code, `Invalid or missing ${label}`);
  }
  return val;
}

function optNullableString(
  val: unknown,
  code: AgreementIntegrityError['code'],
  label: string,
  maxLen = 50000,
  requireExplicitNull = false,
): string | null {
  if (val === null) return null;
  if (val === undefined) {
    if (requireExplicitNull) {
      throw new AgreementIntegrityError(code, `Missing explicit null for ${label}`);
    }
    return null;
  }
  if (typeof val !== 'string' || val.length > maxLen) {
    throw new AgreementIntegrityError(code, `Invalid ${label}`);
  }
  return val;
}

function reqDecimalString(val: unknown, label: string): string {
  if (typeof val !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(val)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid decimal string for ${label}`);
  }
  return val;
}

function normalizeIsoTimestamp(
  val: unknown,
  code: AgreementIntegrityError['code'],
  label: string,
): string {
  if (val instanceof Date) {
    if (!Number.isFinite(val.getTime())) {
      throw new AgreementIntegrityError(code, `Invalid ${label}`);
    }
    return val.toISOString();
  }
  if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(val)) {
    throw new AgreementIntegrityError(code, `Invalid ISO timestamp for ${label}`);
  }
  const d = new Date(val);
  if (!Number.isFinite(d.getTime())) {
    throw new AgreementIntegrityError(code, `Invalid calendar timestamp for ${label}`);
  }
  return d.toISOString();
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function sanitizeServiceDetails(
  raw: unknown,
  strictKeys: boolean,
): CustomerServiceDetails | null {
  if (raw === null) return null;
  if (raw === undefined) {
    if (strictKeys) throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Missing serviceDetails');
    return null;
  }
  if (!isPlainRecord(raw)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid serviceDetails object');
  }
  const sdKeys = ['schemaVersion', 'description', 'specifications', 'components', 'inclusions', 'exclusions', 'customerNotes'] as const;
  if (strictKeys) {
    assertExactKeys(raw, sdKeys, 'INVALID_PRESENTATION', 'serviceDetails');
    assertRequiredKeys(raw, sdKeys, 'INVALID_PRESENTATION', 'serviceDetails');
  }
  if (raw.schemaVersion !== 1) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Unsupported serviceDetails schemaVersion');
  }
  if (!Array.isArray(raw.specifications) || raw.specifications.length > MAX_AGREEMENT_SERVICE_ITEMS) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid serviceDetails specifications');
  }
  if (!Array.isArray(raw.components) || raw.components.length > MAX_AGREEMENT_SERVICE_ITEMS) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid serviceDetails components');
  }
  if (!Array.isArray(raw.inclusions) || raw.inclusions.length > MAX_AGREEMENT_SERVICE_ITEMS) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid serviceDetails inclusions');
  }
  if (!Array.isArray(raw.exclusions) || raw.exclusions.length > MAX_AGREEMENT_SERVICE_ITEMS) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid serviceDetails exclusions');
  }
  const specifications = raw.specifications.map((sp, i) => {
    if (!isPlainRecord(sp)) throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid specification[${i}]`);
    if (strictKeys) {
      assertExactKeys(sp, ['label', 'value'], 'INVALID_PRESENTATION', `specification[${i}]`);
      assertRequiredKeys(sp, ['label', 'value'], 'INVALID_PRESENTATION', `specification[${i}]`);
    }
    return {
      label: reqNonEmptyString(sp.label, 'INVALID_PRESENTATION', `specification[${i}].label`, 500),
      value: reqNonEmptyString(sp.value, 'INVALID_PRESENTATION', `specification[${i}].value`, 5000),
    };
  });
  const components = raw.components.map((cp, i) => {
    if (!isPlainRecord(cp)) throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid component[${i}]`);
    const cKeys = ['name', 'description', 'quantity', 'unit', 'notes'] as const;
    if (strictKeys) {
      assertExactKeys(cp, cKeys, 'INVALID_PRESENTATION', `component[${i}]`);
      assertRequiredKeys(cp, cKeys, 'INVALID_PRESENTATION', `component[${i}]`);
    }
    return {
      name: reqNonEmptyString(cp.name, 'INVALID_PRESENTATION', `component[${i}].name`, 500),
      description: optNullableString(cp.description, 'INVALID_PRESENTATION', `component[${i}].description`, 5000, strictKeys),
      quantity: optNullableString(cp.quantity, 'INVALID_PRESENTATION', `component[${i}].quantity`, 100, strictKeys),
      unit: optNullableString(cp.unit, 'INVALID_PRESENTATION', `component[${i}].unit`, 100, strictKeys),
      notes: optNullableString(cp.notes, 'INVALID_PRESENTATION', `component[${i}].notes`, 5000, strictKeys),
    };
  });
  const inclusions = raw.inclusions.map((inc, i) => reqNonEmptyString(inc, 'INVALID_PRESENTATION', `inclusion[${i}]`, 2000));
  const exclusions = raw.exclusions.map((exc, i) => reqNonEmptyString(exc, 'INVALID_PRESENTATION', `exclusion[${i}]`, 2000));

  return {
    schemaVersion: 1,
    description: optNullableString(raw.description, 'INVALID_PRESENTATION', 'serviceDetails.description', 10000, strictKeys),
    specifications,
    components,
    inclusions,
    exclusions,
    customerNotes: optNullableString(raw.customerNotes, 'INVALID_PRESENTATION', 'serviceDetails.customerNotes', 10000, strictKeys),
  };
}

function sanitizeSnapshotReferenceImages(raw: unknown): CustomerReferenceImage[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 24) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid referenceImages collection');
  }
  const allowed = ['id', 'assetId', 'mimeType', 'sha256', 'width', 'height', 'caption', 'sortOrder'] as const;
  return raw.map((item, idx) => {
    if (!isPlainRecord(item)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid referenceImage[${idx}]`);
    }
    assertExactKeys(item, allowed, 'INVALID_PRESENTATION', `referenceImage[${idx}]`);
    const mimeType = item.mimeType;
    if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Unsupported mimeType on referenceImage[${idx}]`);
    }
    const sha256 = reqNonEmptyString(item.sha256, 'INVALID_PRESENTATION', `referenceImage[${idx}].sha256`, 64);
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid sha256 on referenceImage[${idx}]`);
    }
    if (typeof item.width !== 'number' || !Number.isInteger(item.width) || item.width < 1 || typeof item.height !== 'number' || !Number.isInteger(item.height) || item.height < 1) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid dimensions on referenceImage[${idx}]`);
    }
    if (typeof item.sortOrder !== 'number' || !Number.isInteger(item.sortOrder) || item.sortOrder < 0) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid sortOrder on referenceImage[${idx}]`);
    }
    const assetId = item.assetId !== undefined ? reqNonEmptyString(item.assetId, 'INVALID_PRESENTATION', `referenceImage[${idx}].assetId`, 200) : undefined;
    return {
      id: reqNonEmptyString(item.id, 'INVALID_PRESENTATION', `referenceImage[${idx}].id`, 200),
      ...(assetId ? { assetId } : {}),
      mimeType,
      sha256,
      width: item.width,
      height: item.height,
      caption: optNullableString(item.caption, 'INVALID_PRESENTATION', `referenceImage[${idx}].caption`, 500, false),
      sortOrder: item.sortOrder,
    };
  });
}

function sanitizeEntry(raw: unknown, strictKeys: boolean): CustomerPresentationEntry {
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid presentation entry');
  const reqKeys = ['id', 'name', 'kind', 'packageId', 'serviceDetails'] as const;
  const eKeys = ['id', 'name', 'kind', 'packageId', 'serviceDetails', 'referenceImages'] as const;
  if (strictKeys) {
    assertExactKeys(raw, eKeys, 'INVALID_PRESENTATION', 'entry');
    assertRequiredKeys(raw, reqKeys, 'INVALID_PRESENTATION', 'entry');
  }
  const kind = raw.kind;
  if (kind !== 'PACKAGE' && kind !== 'INCLUDED_DISH' && kind !== 'ITEM' && kind !== 'SERVICE') {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Unsupported structured entry kind');
  }
  const referenceImages = sanitizeSnapshotReferenceImages(raw.referenceImages);
  return {
    id: reqNonEmptyString(raw.id, 'INVALID_PRESENTATION', 'entry.id', 200),
    name: reqNonEmptyString(raw.name, 'INVALID_PRESENTATION', 'entry.name', 500),
    kind,
    packageId: optNullableString(raw.packageId, 'INVALID_PRESENTATION', 'entry.packageId', 200, strictKeys),
    serviceDetails: sanitizeServiceDetails(raw.serviceDetails, strictKeys),
    ...(referenceImages !== undefined ? { referenceImages } : {}),
  };
}

function sanitizeSection(
  raw: unknown,
  strictKeys: boolean,
  seenSectionIds: Set<string>,
  entryCounter: { count: number },
  depth: number,
): CustomerPresentationSection {
  if (depth > 2) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Section hierarchy exceeds 2 levels');
  }
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid section');
  const reqSKeys = ['id', 'title', 'description', 'sortOrder', 'entries', 'children'] as const;
  const sKeys = ['id', 'title', 'description', 'sortOrder', 'entries', 'children', 'referenceImages'] as const;
  if (strictKeys) {
    assertExactKeys(raw, sKeys, 'INVALID_PRESENTATION', 'section');
    assertRequiredKeys(raw, reqSKeys, 'INVALID_PRESENTATION', 'section');
  }
  const id = reqNonEmptyString(raw.id, 'INVALID_PRESENTATION', 'section.id', 200);
  if (seenSectionIds.has(id)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate section ID "${id}"`);
  }
  seenSectionIds.add(id);
  if (seenSectionIds.size > MAX_AGREEMENT_SECTIONS) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Section count exceeds maximum limit');
  }
  if (typeof raw.sortOrder !== 'number' || !Number.isInteger(raw.sortOrder)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid section.sortOrder');
  }
  if (!Array.isArray(raw.entries) || !Array.isArray(raw.children)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid section entries or children');
  }
  const entries = raw.entries.map(e => {
    entryCounter.count += 1;
    if (entryCounter.count > MAX_AGREEMENT_ENTRIES) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Entry count exceeds maximum limit');
    }
    return sanitizeEntry(e, strictKeys);
  });
  const children = raw.children.map(c => sanitizeSection(c, strictKeys, seenSectionIds, entryCounter, depth + 1));

  const referenceImages = sanitizeSnapshotReferenceImages(raw.referenceImages);
  return {
    id,
    title: reqNonEmptyString(raw.title, 'INVALID_PRESENTATION', 'section.title', 500),
    description: optNullableString(raw.description, 'INVALID_PRESENTATION', 'section.description', 5000, strictKeys),
    sortOrder: raw.sortOrder,
    entries,
    children,
    ...(referenceImages !== undefined ? { referenceImages } : {}),
  };
}

function validateStructuredCommercialSemantics(p: CustomerQuotationPresentationV1): void {
  if (p.review.commercialVersion === null || !Number.isInteger(p.review.commercialVersion) || p.review.commercialVersion < 1) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Structured presentation requires valid review.commercialVersion');
  }

  const allSectionIds = new Set<string>();
  const allEntries: CustomerPresentationEntry[] = [];
  const seenEntryIds = new Set<string>();
  const packageEntriesByPkgId = new Map<string, { entry: CustomerPresentationEntry; sectionId: string | null }>();

  const recordEntry = (e: CustomerPresentationEntry, sectionId: string | null) => {
    if (seenEntryIds.has(e.id)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate presentation entry identity: ${e.id}`);
    }
    seenEntryIds.add(e.id);
    allEntries.push(e);
    if (e.kind === 'PACKAGE') {
      if (!e.packageId) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PACKAGE entry "${e.id}" missing packageId`);
      }
      if (packageEntriesByPkgId.has(e.packageId)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate PACKAGE presentation occurrence for package "${e.packageId}"`);
      }
      if (e.serviceDetails !== null) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PACKAGE entry "${e.id}" cannot duplicate package-level serviceDetails`);
      }
      packageEntriesByPkgId.set(e.packageId, { entry: e, sectionId });
    }
  };

  const collectSection = (sec: CustomerPresentationSection) => {
    allSectionIds.add(sec.id);
    for (const e of sec.entries) recordEntry(e, sec.id);
    for (const c of sec.children) collectSection(c);
  };
  for (const root of p.sections) collectSection(root);
  for (const e of p.unsectionedEntries) recordEntry(e, null);

  const entryById = new Map(allEntries.map(e => [e.id, e]));
  for (const e of allEntries) {
    if ((e.kind === 'ITEM' || e.kind === 'SERVICE') && e.packageId !== null) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `${e.kind} entry "${e.id}" cannot reference a packageId`);
    }
    if (e.kind === 'INCLUDED_DISH' && e.serviceDetails !== null) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `INCLUDED_DISH "${e.id}" cannot carry serviceDetails`);
    }
  }

  const seenPkgIds = new Set<string>();
  const seenPkgLineIds = new Set<string>();
  const seenDisplayRefs = new Set<string>();
  const claimedDishIds = new Set<string>();
  const pkgByLineId = new Map<string, (typeof p.commercialPackages)[number]>();

  for (const pkg of p.commercialPackages) {
    if (seenPkgIds.has(pkg.id)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate commercial package identity: ${pkg.id}`);
    }
    seenPkgIds.add(pkg.id);
    if (seenPkgLineIds.has(pkg.lineId)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate commercial package lineId: ${pkg.lineId}`);
    }
    seenPkgLineIds.add(pkg.lineId);
    if (seenDisplayRefs.has(pkg.displayReference)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Ambiguous duplicate displayReference "${pkg.displayReference}"`);
    }
    seenDisplayRefs.add(pkg.displayReference);
    pkgByLineId.set(pkg.lineId, pkg);

    if (pkg.pricingMode !== 'PER_PERSON' && pkg.pricingMode !== 'FIXED') {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Unsupported package pricingMode: ${pkg.pricingMode}`);
    }
    if (pkg.sectionId !== null && !allSectionIds.has(pkg.sectionId)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Package "${pkg.id}" references unknown sectionId "${pkg.sectionId}"`);
    }

    const pkgEntry = packageEntriesByPkgId.get(pkg.id);
    if (pkgEntry) {
      if (pkgEntry.entry.id !== pkg.lineId) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PACKAGE entry "${pkgEntry.entry.id}" does not match package lineId "${pkg.lineId}"`);
      }
      if (pkgEntry.entry.name !== pkg.name) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PACKAGE entry "${pkgEntry.entry.id}" name does not match package "${pkg.id}"`);
      }
      if (pkgEntry.sectionId !== pkg.sectionId) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PACKAGE entry "${pkgEntry.entry.id}" sectionId disagrees with package "${pkg.id}"`);
      }
    }

    const pkgQty = new Prisma.Decimal(pkg.quantity);
    const pkgRate = new Prisma.Decimal(pkg.rate);
    const pkgAmount = new Prisma.Decimal(pkg.amount);
    if (pkgQty.lt(0) || pkgRate.lt(0) || pkgAmount.lt(0)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Negative commercial value on package "${pkg.id}"`);
    }
    if (pkg.pricingMode === 'FIXED') {
      if (['person', 'people', 'guest', 'guests', 'pax'].includes((pkg.unit ?? '').trim().toLowerCase())) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `FIXED package "${pkg.id}" cannot use a per-person unit`);
      }
      if (!pkgQty.eq(1)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `FIXED package "${pkg.id}" must have quantity 1`);
      }
      if (!pkgRate.eq(0) && !pkgRate.eq(pkgAmount)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `FIXED package "${pkg.id}" rate/amount mismatch`);
      }
    } else {
      if (!pkgQty.isInteger() || pkgQty.lt(1)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PER_PERSON package "${pkg.id}" quantity must be a whole number >= 1`);
      }
      const expectedAmt = pkgQty.mul(pkgRate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (!expectedAmt.eq(pkgAmount)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `PER_PERSON package "${pkg.id}" amount mismatch`);
      }
    }

    const seenInPkg = new Set<string>();
    for (const dishId of pkg.includedEntryIds) {
      if (seenInPkg.has(dishId)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate includedEntryId "${dishId}" in package "${pkg.id}"`);
      }
      seenInPkg.add(dishId);
      const dish = entryById.get(dishId);
      if (!dish || dish.kind !== 'INCLUDED_DISH' || dish.packageId !== pkg.id) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid package membership for entry "${dishId}" in package "${pkg.id}"`);
      }
      claimedDishIds.add(dishId);
    }
  }

  for (const e of allEntries) {
    if (e.kind === 'INCLUDED_DISH' && !claimedDishIds.has(e.id)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Orphan or unlinked INCLUDED_DISH entry: ${e.id}`);
    }
  }

  const seenRowIds = new Set<string>();
  const seenGroupRowPkgIds = new Set<string>();
  const chargeableItemEntries = new Map(allEntries.filter(e => e.kind === 'ITEM' || e.kind === 'SERVICE').map(e => [e.id, e]));
  let subtotalCalc = new Prisma.Decimal(0);

  for (const row of p.commercialSummary.rows) {
    if (seenRowIds.has(row.id)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate commercial row identity: ${row.id}`);
    }
    seenRowIds.add(row.id);
    if (row.kind !== 'GROUP' && row.kind !== 'ITEM' && row.kind !== 'SERVICE') {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Unsupported commercial row kind: ${row.kind}`);
    }
    const rQty = new Prisma.Decimal(row.quantity);
    const rRate = new Prisma.Decimal(row.rate);
    const rAmt = new Prisma.Decimal(row.amount);
    if (rQty.lt(0) || rRate.lt(0) || rAmt.lt(0)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Negative commercial row value on "${row.id}"`);
    }
    subtotalCalc = subtotalCalc.plus(rAmt);

    if (row.kind === 'GROUP') {
      const pkg = pkgByLineId.get(row.id);
      if (!pkg || row.packageId !== pkg.id) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Commercial row "${row.id}" has invalid package association`);
      }
      if (seenGroupRowPkgIds.has(pkg.id)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Duplicate commercial charge for package "${pkg.id}"`);
      }
      seenGroupRowPkgIds.add(pkg.id);
      if (
        row.name !== pkg.name ||
        !rQty.eq(pkg.quantity) ||
        row.unit !== pkg.unit ||
        !rRate.eq(pkg.rate) ||
        !rAmt.eq(pkg.amount)
      ) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Commercial row "${row.id}" disagrees with package "${pkg.id}"`);
      }
    } else {
      if (row.packageId !== null) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Non-GROUP commercial row "${row.id}" cannot carry packageId`);
      }
      if (rQty.lte(0)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Non-GROUP commercial row "${row.id}" requires positive quantity`);
      }
      const expectedAmt = rQty.mul(rRate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (!expectedAmt.eq(rAmt)) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Commercial row "${row.id}" quantity*rate != amount`);
      }
      const ent = chargeableItemEntries.get(row.id);
      if (!ent || ent.kind !== row.kind || ent.name !== row.name) {
        throw new AgreementIntegrityError('INVALID_PRESENTATION', `Commercial row "${row.id}" missing or mismatched presentation entry`);
      }
      chargeableItemEntries.delete(row.id);
    }
  }

  if (seenGroupRowPkgIds.size !== p.commercialPackages.length) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary missing charge for one or more packages');
  }
  if (chargeableItemEntries.size > 0) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary missing charge for one or more ITEM/SERVICE entries');
  }

  const cs = p.commercialSummary;
  const subtotal = new Prisma.Decimal(cs.subtotal);
  const discount = new Prisma.Decimal(cs.discount);
  const extraCharges = new Prisma.Decimal(cs.extraCharges);
  const taxable = new Prisma.Decimal(cs.taxable);
  const gstPercent = new Prisma.Decimal(cs.gstPercent);
  const gst = new Prisma.Decimal(cs.gst);
  const total = new Prisma.Decimal(cs.total);

  if (discount.isNegative() || extraCharges.isNegative() || gstPercent.isNegative() || gstPercent.gt('999.99')) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid commercial summary discount, extra charges, or GST percentage');
  }
  if (!subtotalCalc.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).eq(subtotal)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary subtotal does not match sum of rows');
  }
  const rawTaxable = subtotal.minus(discount).plus(extraCharges);
  if (rawTaxable.isNegative()) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Discount exceeds subtotal and extra charges');
  }
  if (!rawTaxable.eq(taxable)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary taxable amount mismatch');
  }
  const expectedGst = taxable.mul(gstPercent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (!expectedGst.eq(gst)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary GST amount mismatch');
  }
  if (!taxable.plus(gst).eq(total)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Commercial summary grand total mismatch');
  }
}

function sanitizePresentation(raw: unknown, strictKeys: boolean): CustomerQuotationPresentationV1 {
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Presentation must be a plain object');
  const topKeys = [
    'projectionSchemaVersion',
    'presentationMode',
    'quotation',
    'customer',
    'event',
    'sections',
    'unsectionedEntries',
    'commercialPackages',
    'commercialSummary',
    'terms',
    'review',
  ] as const;
  if (strictKeys) {
    assertExactKeys(raw, topKeys, 'INVALID_PRESENTATION', 'presentation');
    assertRequiredKeys(raw, topKeys, 'INVALID_PRESENTATION', 'presentation');
  }
  if (raw.projectionSchemaVersion !== 1 || raw.presentationMode !== 'STRUCTURED') {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Only structured CustomerQuotationPresentationV1 is supported');
  }
  if (!isPlainRecord(raw.quotation) || !isPlainRecord(raw.customer) || !isPlainRecord(raw.event) || !isPlainRecord(raw.commercialSummary) || !isPlainRecord(raw.terms) || !isPlainRecord(raw.review)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Missing required nested presentation objects');
  }
  if (strictKeys) {
    assertExactKeys(raw.quotation, ['reference', 'status', 'date'], 'INVALID_PRESENTATION', 'presentation.quotation');
    assertRequiredKeys(raw.quotation, ['reference', 'status', 'date'], 'INVALID_PRESENTATION', 'presentation.quotation');
    assertExactKeys(raw.customer, ['name'], 'INVALID_PRESENTATION', 'presentation.customer');
    assertRequiredKeys(raw.customer, ['name'], 'INVALID_PRESENTATION', 'presentation.customer');
    assertExactKeys(raw.event, ['date', 'type', 'venue', 'guestCount'], 'INVALID_PRESENTATION', 'presentation.event');
    assertRequiredKeys(raw.event, ['date', 'type', 'venue', 'guestCount'], 'INVALID_PRESENTATION', 'presentation.event');
    const csKeys = ['rows', 'subtotal', 'discount', 'extraCharges', 'taxable', 'gstPercent', 'gst', 'total'] as const;
    assertExactKeys(raw.commercialSummary, csKeys, 'INVALID_PRESENTATION', 'presentation.commercialSummary');
    assertRequiredKeys(raw.commercialSummary, csKeys, 'INVALID_PRESENTATION', 'presentation.commercialSummary');
    assertExactKeys(raw.terms, ['notes', 'terms'], 'INVALID_PRESENTATION', 'presentation.terms');
    assertRequiredKeys(raw.terms, ['notes', 'terms'], 'INVALID_PRESENTATION', 'presentation.terms');
    assertExactKeys(raw.review, ['commercialVersion', 'reviewVersion'], 'INVALID_PRESENTATION', 'presentation.review');
    assertRequiredKeys(raw.review, ['commercialVersion', 'reviewVersion'], 'INVALID_PRESENTATION', 'presentation.review');
  }

  if (typeof raw.event.guestCount !== 'number' || !Number.isInteger(raw.event.guestCount) || raw.event.guestCount < 0) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid event.guestCount');
  }
  if (!Array.isArray(raw.sections) || !Array.isArray(raw.unsectionedEntries) || !Array.isArray(raw.commercialPackages) || !Array.isArray(raw.commercialSummary.rows)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid presentation arrays');
  }

  const seenSectionIds = new Set<string>();
  const entryCounter = { count: 0 };
  const sections = raw.sections.map(s => sanitizeSection(s, strictKeys, seenSectionIds, entryCounter, 1));
  const unsectionedEntries = raw.unsectionedEntries.map(e => {
    entryCounter.count += 1;
    if (entryCounter.count > MAX_AGREEMENT_ENTRIES) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Entry count exceeds maximum limit');
    }
    return sanitizeEntry(e, strictKeys);
  });

  const reqPkgKeys = ['id', 'lineId', 'name', 'displayReference', 'pricingMode', 'quantity', 'unit', 'rate', 'amount', 'includedEntryIds', 'sectionId', 'serviceDetails'] as const;
  const pkgKeys = ['id', 'lineId', 'name', 'displayReference', 'pricingMode', 'quantity', 'unit', 'rate', 'amount', 'includedEntryIds', 'sectionId', 'serviceDetails', 'referenceImages'] as const;
  const commercialPackages = raw.commercialPackages.map((pkg, idx) => {
    if (!isPlainRecord(pkg)) throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid commercialPackage[${idx}]`);
    if (strictKeys) {
      assertExactKeys(pkg, pkgKeys, 'INVALID_PRESENTATION', `commercialPackage[${idx}]`);
      assertRequiredKeys(pkg, reqPkgKeys, 'INVALID_PRESENTATION', `commercialPackage[${idx}]`);
    }
    if (!Array.isArray(pkg.includedEntryIds)) {
      throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid commercialPackage[${idx}].includedEntryIds`);
    }
    const pkgReferenceImages = sanitizeSnapshotReferenceImages(pkg.referenceImages);
    return {
      id: reqNonEmptyString(pkg.id, 'INVALID_PRESENTATION', `commercialPackage[${idx}].id`, 200),
      lineId: reqNonEmptyString(pkg.lineId, 'INVALID_PRESENTATION', `commercialPackage[${idx}].lineId`, 200),
      name: reqNonEmptyString(pkg.name, 'INVALID_PRESENTATION', `commercialPackage[${idx}].name`, 500),
      displayReference: reqNonEmptyString(pkg.displayReference, 'INVALID_PRESENTATION', `commercialPackage[${idx}].displayReference`, 100),
      pricingMode: reqNonEmptyString(pkg.pricingMode, 'INVALID_PRESENTATION', `commercialPackage[${idx}].pricingMode`, 50),
      quantity: reqDecimalString(pkg.quantity, `commercialPackage[${idx}].quantity`),
      unit: optNullableString(pkg.unit, 'INVALID_PRESENTATION', `commercialPackage[${idx}].unit`, 100, strictKeys),
      rate: reqDecimalString(pkg.rate, `commercialPackage[${idx}].rate`),
      amount: reqDecimalString(pkg.amount, `commercialPackage[${idx}].amount`),
      includedEntryIds: pkg.includedEntryIds.map((eid, j) => reqNonEmptyString(eid, 'INVALID_PRESENTATION', `includedEntryId[${j}]`, 200)),
      sectionId: optNullableString(pkg.sectionId, 'INVALID_PRESENTATION', `commercialPackage[${idx}].sectionId`, 200, strictKeys),
      serviceDetails: sanitizeServiceDetails(pkg.serviceDetails, strictKeys),
      ...(pkgReferenceImages !== undefined ? { referenceImages: pkgReferenceImages } : {}),
    };
  });

  const rowKeys = ['id', 'name', 'kind', 'packageId', 'quantity', 'unit', 'rate', 'amount'] as const;
  const rows: CustomerCommercialRow[] = raw.commercialSummary.rows.map((r, idx) => {
    if (!isPlainRecord(r)) throw new AgreementIntegrityError('INVALID_PRESENTATION', `Invalid commercialRow[${idx}]`);
    if (strictKeys) {
      assertExactKeys(r, rowKeys, 'INVALID_PRESENTATION', `commercialRow[${idx}]`);
      assertRequiredKeys(r, rowKeys, 'INVALID_PRESENTATION', `commercialRow[${idx}]`);
    }
    return {
      id: reqNonEmptyString(r.id, 'INVALID_PRESENTATION', `commercialRow[${idx}].id`, 200),
      name: reqNonEmptyString(r.name, 'INVALID_PRESENTATION', `commercialRow[${idx}].name`, 500),
      kind: reqNonEmptyString(r.kind, 'INVALID_PRESENTATION', `commercialRow[${idx}].kind`, 50),
      packageId: optNullableString(r.packageId, 'INVALID_PRESENTATION', `commercialRow[${idx}].packageId`, 200, strictKeys),
      quantity: reqDecimalString(r.quantity, `commercialRow[${idx}].quantity`),
      unit: optNullableString(r.unit, 'INVALID_PRESENTATION', `commercialRow[${idx}].unit`, 100, strictKeys),
      rate: reqDecimalString(r.rate, `commercialRow[${idx}].rate`),
      amount: reqDecimalString(r.amount, `commercialRow[${idx}].amount`),
    };
  });

  const reviewCv = raw.review.commercialVersion;
  const reviewRv = raw.review.reviewVersion;
  if (reviewCv !== null && (typeof reviewCv !== 'number' || !Number.isInteger(reviewCv) || reviewCv < 1)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid review.commercialVersion');
  }
  if (reviewRv !== null && (typeof reviewRv !== 'number' || !Number.isInteger(reviewRv) || reviewRv < 1)) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', 'Invalid review.reviewVersion');
  }

  const sanitized: CustomerQuotationPresentationV1 = {
    projectionSchemaVersion: 1,
    presentationMode: 'STRUCTURED',
    quotation: {
      reference: reqNonEmptyString(raw.quotation.reference, 'INVALID_PRESENTATION', 'quotation.reference', 200),
      status: optNullableString(raw.quotation.status, 'INVALID_PRESENTATION', 'quotation.status', 100, strictKeys),
      date: raw.quotation.date === null ? null : normalizeIsoTimestamp(raw.quotation.date, 'INVALID_PRESENTATION', 'quotation.date'),
    },
    customer: {
      name: reqNonEmptyString(raw.customer.name, 'INVALID_PRESENTATION', 'customer.name', 500),
    },
    event: {
      date: normalizeIsoTimestamp(raw.event.date, 'INVALID_PRESENTATION', 'event.date'),
      type: reqNonEmptyString(raw.event.type, 'INVALID_PRESENTATION', 'event.type', 500),
      venue: reqNonEmptyString(raw.event.venue, 'INVALID_PRESENTATION', 'event.venue', 500),
      guestCount: raw.event.guestCount,
    },
    sections,
    unsectionedEntries,
    commercialPackages,
    commercialSummary: {
      rows,
      subtotal: reqDecimalString(raw.commercialSummary.subtotal, 'commercialSummary.subtotal'),
      discount: reqDecimalString(raw.commercialSummary.discount, 'commercialSummary.discount'),
      extraCharges: reqDecimalString(raw.commercialSummary.extraCharges, 'commercialSummary.extraCharges'),
      taxable: reqDecimalString(raw.commercialSummary.taxable, 'commercialSummary.taxable'),
      gstPercent: reqDecimalString(raw.commercialSummary.gstPercent, 'commercialSummary.gstPercent'),
      gst: reqDecimalString(raw.commercialSummary.gst, 'commercialSummary.gst'),
      total: reqDecimalString(raw.commercialSummary.total, 'commercialSummary.total'),
    },
    terms: {
      notes: optNullableString(raw.terms.notes, 'INVALID_PRESENTATION', 'terms.notes', 50000, strictKeys),
      terms: optNullableString(raw.terms.terms, 'INVALID_PRESENTATION', 'terms.terms', 50000, strictKeys),
    },
    review: {
      commercialVersion: reviewCv,
      reviewVersion: reviewRv,
    },
  };

  try {
    assertStructuredProjection(sanitized);
  } catch (err) {
    throw new AgreementIntegrityError('INVALID_PRESENTATION', err instanceof Error ? err.message : 'Invalid structured projection');
  }
  validateStructuredCommercialSemantics(sanitized);
  return sanitized;
}

function sanitizeBranding(raw: unknown, strictKeys: boolean): FrozenAgreementBrandingV1 {
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_BRANDING', 'Branding must be a plain object');
  const bKeys = ['name', 'legalName', 'tagline', 'website', 'contact', 'altContact', 'email', 'address', 'gstNumber', 'logoDataUri'] as const;
  if (strictKeys) {
    assertExactKeys(raw, bKeys, 'INVALID_BRANDING', 'branding');
    assertRequiredKeys(raw, bKeys, 'INVALID_BRANDING', 'branding');
  }
  const logoDataUri = optNullableString(raw.logoDataUri, 'INVALID_BRANDING', 'branding.logoDataUri', 3 * 1024 * 1024, strictKeys);
  if (logoDataUri !== null) {
    try {
      assertValidLogoDataUri(logoDataUri);
    } catch (err) {
      throw new AgreementIntegrityError('INVALID_BRANDING', err instanceof Error ? err.message : 'Invalid branding logoDataUri');
    }
  }
  return {
    name: reqNonEmptyString(raw.name, 'INVALID_BRANDING', 'branding.name', 300),
    legalName: optNullableString(raw.legalName, 'INVALID_BRANDING', 'branding.legalName', 300, strictKeys),
    tagline: optNullableString(raw.tagline, 'INVALID_BRANDING', 'branding.tagline', 300, strictKeys),
    website: optNullableString(raw.website, 'INVALID_BRANDING', 'branding.website', 300, strictKeys),
    contact: optNullableString(raw.contact, 'INVALID_BRANDING', 'branding.contact', 100, strictKeys),
    altContact: optNullableString(raw.altContact, 'INVALID_BRANDING', 'branding.altContact', 100, strictKeys),
    email: optNullableString(raw.email, 'INVALID_BRANDING', 'branding.email', 200, strictKeys),
    address: optNullableString(raw.address, 'INVALID_BRANDING', 'branding.address', 1000, strictKeys),
    gstNumber: optNullableString(raw.gstNumber, 'INVALID_BRANDING', 'branding.gstNumber', 100, strictKeys),
    logoDataUri,
  };
}

function sanitizeApplicableTerms(
  raw: unknown,
  strictKeys: boolean,
  quotationTerms: string | null,
): AgreementApplicableTermsV1 {
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'applicableTerms must be a plain object');
  const tKeys = ['schemaVersion', 'source', 'content'] as const;
  if (strictKeys) {
    assertExactKeys(raw, tKeys, 'INVALID_APPLICABLE_TERMS', 'applicableTerms');
    assertRequiredKeys(raw, tKeys, 'INVALID_APPLICABLE_TERMS', 'applicableTerms');
  }
  if (raw.schemaVersion !== 1) {
    throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'Unsupported applicableTerms schemaVersion');
  }
  const source = raw.source;
  if (source !== 'SAVED_QUOTATION_TERMS' && source !== 'EXPLICIT_APPROVED_TERMS' && source !== 'EXPLICIT_NONE') {
    throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'Unsupported applicableTerms source');
  }
  if (typeof raw.content !== 'string' || raw.content.length > 50000) {
    throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'Invalid applicableTerms content');
  }
  if (source === 'EXPLICIT_NONE' && raw.content !== '') {
    throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'EXPLICIT_NONE terms must have empty content');
  }
  if (source === 'EXPLICIT_APPROVED_TERMS' && raw.content.trim().length === 0) {
    throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'EXPLICIT_APPROVED_TERMS requires non-empty content');
  }
  if (source === 'SAVED_QUOTATION_TERMS') {
    if (quotationTerms === null || raw.content.trim().length === 0) {
      throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'SAVED_QUOTATION_TERMS requires non-empty saved quotation terms');
    }
    if (raw.content !== quotationTerms) {
      throw new AgreementIntegrityError('INVALID_APPLICABLE_TERMS', 'SAVED_QUOTATION_TERMS content must exactly match frozen quotation terms');
    }
  }
  return { schemaVersion: 1, source, content: raw.content };
}

function sanitizeIdentity(
  raw: unknown,
  presentation: CustomerQuotationPresentationV1,
  strictKeys: boolean,
): AgreementIdentityV1 {
  if (!isPlainRecord(raw)) throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'identity must be a plain object');
  const iKeys = ['agreementId', 'quotationId', 'quotationReference', 'commercialVersion', 'issuedAt'] as const;
  if (strictKeys) {
    assertExactKeys(raw, iKeys, 'INVALID_SNAPSHOT_STRUCTURE', 'identity');
    assertRequiredKeys(raw, iKeys, 'INVALID_SNAPSHOT_STRUCTURE', 'identity');
  }
  const agreementId = reqNonEmptyString(raw.agreementId, 'INVALID_SNAPSHOT_STRUCTURE', 'identity.agreementId', 200);
  const quotationId = reqNonEmptyString(raw.quotationId, 'INVALID_SNAPSHOT_STRUCTURE', 'identity.quotationId', 200);
  const quotationReference = reqNonEmptyString(
    raw.quotationReference,
    'INVALID_SNAPSHOT_STRUCTURE',
    'identity.quotationReference',
    200,
  );
  if (typeof raw.commercialVersion !== 'number' || !Number.isInteger(raw.commercialVersion) || raw.commercialVersion < 1) {
    throw new AgreementIntegrityError('COMMERCIAL_VERSION_MISMATCH', 'Invalid identity.commercialVersion');
  }
  const issuedAt = normalizeIsoTimestamp(raw.issuedAt, 'INVALID_SNAPSHOT_STRUCTURE', 'identity.issuedAt');

  if (quotationReference !== presentation.quotation.reference) {
    throw new AgreementIntegrityError(
      'QUOTATION_IDENTITY_MISMATCH',
      'Agreement quotationReference does not match embedded presentation reference',
    );
  }
  if (presentation.review.commercialVersion !== null && raw.commercialVersion !== presentation.review.commercialVersion) {
    throw new AgreementIntegrityError(
      'COMMERCIAL_VERSION_MISMATCH',
      'Agreement commercialVersion does not match embedded presentation commercialVersion',
    );
  }

  return {
    agreementId,
    quotationId,
    quotationReference,
    commercialVersion: raw.commercialVersion,
    issuedAt,
  };
}

/**
 * Pure constructor for `AgreementSnapshotEnvelopeV2`.
 * Builds detached allowlisted copies, validates identity/presentation/branding/terms,
 * canonically serializes payload (`CANONICAL_JSON_V1`), hashes with SHA-256, and deep-freezes.
 */
export function createAgreementSnapshotV2(
  input: CreateAgreementSnapshotV2Input,
): AgreementSnapshotEnvelopeV2 {
  if (!input || typeof input !== 'object') {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Snapshot input is required');
  }
  const presentation = sanitizePresentation(input.presentation, false);
  const identity = sanitizeIdentity(input.identity, presentation, false);
  const branding = sanitizeBranding(input.branding, false);
  const applicableTerms = sanitizeApplicableTerms(input.applicableTerms, false, presentation.terms.terms);

  const payload: AgreementSnapshotPayloadV2 = {
    identity,
    presentation,
    branding,
    applicableTerms,
  };
  const canonicalPayload = canonicalSerialize(payload);
  if (Buffer.byteLength(canonicalPayload, 'utf8') > MAX_AGREEMENT_ENVELOPE_BYTES) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Snapshot exceeds maximum serialized size');
  }
  const payloadSha256 = sha256Utf8(canonicalPayload);

  return deepFreeze({
    schemaVersion: AGREEMENT_SNAPSHOT_SCHEMA_VERSION_V2,
    payload,
    integrity: {
      algorithm: SNAPSHOT_HASH_ALGORITHM,
      canonicalization: CANONICAL_JSON_V1,
      payloadSha256,
    },
  });
}

/**
 * Strictly validates and verifies an `AgreementSnapshotEnvelopeV2` against its exact stored
 * payload SHA-256 checksum (prior to any reconstruction), validates runtime contract &
 * commercial semantics, and checks optional `AgreementRevisionContext`. Never falls back to v1.
 */
export function verifyAgreementSnapshotV2(
  snapshot: unknown,
  expectedContext?: AgreementRevisionContext,
): VerifiedAgreementSnapshotV2 {
  assertSafeStoredJson(snapshot);
  if (!isPlainRecord(snapshot)) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Snapshot envelope must be a plain object');
  }
  if (snapshot.schemaVersion !== AGREEMENT_SNAPSHOT_SCHEMA_VERSION_V2) {
    throw new AgreementIntegrityError('UNSUPPORTED_SNAPSHOT_VERSION', 'Expected agreement snapshot schemaVersion 2');
  }
  assertExactKeys(snapshot, ['schemaVersion', 'payload', 'integrity'], 'INVALID_SNAPSHOT_STRUCTURE', 'envelope');
  assertRequiredKeys(snapshot, ['schemaVersion', 'payload', 'integrity'], 'INVALID_SNAPSHOT_STRUCTURE', 'envelope');

  if (!isPlainRecord(snapshot.integrity)) {
    throw new AgreementIntegrityError('INVALID_INTEGRITY_METADATA', 'Missing or invalid integrity metadata');
  }
  assertExactKeys(
    snapshot.integrity,
    ['algorithm', 'canonicalization', 'payloadSha256'],
    'INVALID_INTEGRITY_METADATA',
    'integrity',
  );
  assertRequiredKeys(
    snapshot.integrity,
    ['algorithm', 'canonicalization', 'payloadSha256'],
    'INVALID_INTEGRITY_METADATA',
    'integrity',
  );
  if (snapshot.integrity.algorithm !== SNAPSHOT_HASH_ALGORITHM) {
    throw new AgreementIntegrityError('INVALID_INTEGRITY_METADATA', 'Unsupported snapshot hash algorithm');
  }
  if (snapshot.integrity.canonicalization !== CANONICAL_JSON_V1) {
    throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Unsupported snapshot canonicalization');
  }
  if (!isValidSha256Hex(snapshot.integrity.payloadSha256)) {
    throw new AgreementIntegrityError('INVALID_INTEGRITY_METADATA', 'Malformed snapshot payloadSha256');
  }

  if (!isPlainRecord(snapshot.payload)) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Missing or invalid snapshot payload');
  }

  // B-07: Hash the exact stored payload BEFORE any validation reconstruction or normalization
  const exactStoredCanonical = canonicalSerialize(snapshot.payload);
  if (Buffer.byteLength(exactStoredCanonical, 'utf8') > MAX_AGREEMENT_ENVELOPE_BYTES) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Snapshot exceeds maximum serialized size');
  }
  const actualSha256 = sha256Utf8(exactStoredCanonical);
  if (actualSha256 !== snapshot.integrity.payloadSha256) {
    throw new AgreementIntegrityError('SNAPSHOT_CHECKSUM_MISMATCH', 'Agreement snapshot payload checksum mismatch');
  }

  assertExactKeys(
    snapshot.payload,
    ['identity', 'presentation', 'branding', 'applicableTerms'],
    'INVALID_SNAPSHOT_STRUCTURE',
    'payload',
  );
  assertRequiredKeys(
    snapshot.payload,
    ['identity', 'presentation', 'branding', 'applicableTerms'],
    'INVALID_SNAPSHOT_STRUCTURE',
    'payload',
  );

  const presentation = sanitizePresentation(snapshot.payload.presentation, true);
  const identity = sanitizeIdentity(snapshot.payload.identity, presentation, true);
  const branding = sanitizeBranding(snapshot.payload.branding, true);
  const applicableTerms = sanitizeApplicableTerms(snapshot.payload.applicableTerms, true, presentation.terms.terms);

  const payload: AgreementSnapshotPayloadV2 = {
    identity,
    presentation,
    branding,
    applicableTerms,
  };
  const reconstructedCanonical = canonicalSerialize(payload);
  if (reconstructedCanonical !== exactStoredCanonical) {
    throw new AgreementIntegrityError('SNAPSHOT_CHECKSUM_MISMATCH', 'Stored payload contains non-canonical fields or formatting');
  }

  const fields: {
    agreementId: FieldVerificationState;
    quotationId: FieldVerificationState;
    commercialVersion: FieldVerificationState;
    issuedAt: FieldVerificationState;
  } = {
    agreementId: 'NOT_SUPPLIED',
    quotationId: 'NOT_SUPPLIED',
    commercialVersion: 'NOT_SUPPLIED',
    issuedAt: 'NOT_SUPPLIED',
  };

  if (expectedContext) {
    if (expectedContext.agreementId !== undefined) {
      if (identity.agreementId !== expectedContext.agreementId) {
        throw new AgreementIntegrityError('AGREEMENT_IDENTITY_MISMATCH', 'Agreement ID does not match revision context');
      }
      fields.agreementId = 'MATCHED';
    }
    if (expectedContext.quotationId !== undefined) {
      if (identity.quotationId !== expectedContext.quotationId) {
        throw new AgreementIntegrityError('QUOTATION_IDENTITY_MISMATCH', 'Quotation ID does not match revision context');
      }
      fields.quotationId = 'MATCHED';
    }
    if (expectedContext.commercialVersion !== undefined) {
      if (identity.commercialVersion !== expectedContext.commercialVersion) {
        throw new AgreementIntegrityError('COMMERCIAL_VERSION_MISMATCH', 'Commercial version does not match revision context');
      }
      fields.commercialVersion = 'MATCHED';
    }
    if (expectedContext.issuedAt !== undefined) {
      const expIso = normalizeIsoTimestamp(expectedContext.issuedAt, 'ISSUED_AT_MISMATCH', 'expectedContext.issuedAt');
      if (identity.issuedAt !== expIso) {
        throw new AgreementIntegrityError('ISSUED_AT_MISMATCH', 'Issued timestamp does not match revision context');
      }
      fields.issuedAt = 'MATCHED';
    }
  }

  const vals = Object.values(fields);
  const status: ContextVerificationStatus = vals.every(v => v === 'MATCHED')
    ? 'VERIFIED'
    : vals.every(v => v === 'NOT_SUPPLIED')
      ? 'NOT_CHECKED'
      : 'PARTIALLY_VERIFIED';

  return deepFreeze({
    schemaVersion: 2,
    integrityStatus: 'SNAPSHOT_CHECKSUM_VERIFIED',
    contextVerification: { status, fields },
    contextVerified: status === 'VERIFIED',
    payload,
    integrity: {
      algorithm: SNAPSHOT_HASH_ALGORITHM,
      canonicalization: CANONICAL_JSON_V1,
      payloadSha256: actualSha256,
    },
  });
}

/**
 * Pure adapter projecting a verified `AgreementSnapshotEnvelopeV2` into `AgreementPresentationV1`.
 * Does not recalculate commercial amounts, query the database, or load external branding/terms.
 */
export function projectAgreementPresentation(
  verifiedSnapshot: VerifiedAgreementSnapshotV2,
): AgreementPresentationV1 {
  if (!verifiedSnapshot || verifiedSnapshot.schemaVersion !== 2 || verifiedSnapshot.integrityStatus !== 'SNAPSHOT_CHECKSUM_VERIFIED') {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Agreement presentation requires a verified version 2 snapshot');
  }
  const reVerified = verifyAgreementSnapshotV2({
    schemaVersion: 2,
    payload: verifiedSnapshot.payload,
    integrity: verifiedSnapshot.integrity,
  });
  return deepFreeze({
    schemaVersion: 1,
    documentType: 'AGREEMENT',
    identity: reVerified.payload.identity,
    presentation: reVerified.payload.presentation,
    branding: reVerified.payload.branding,
    applicableTerms: reVerified.payload.applicableTerms,
  });
}
