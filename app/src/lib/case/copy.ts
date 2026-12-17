/**
 * Deterministic EN · ES · ΕΛ comparison copy for Owly V3 (`plainpaper.case/v1`).
 *
 * Browser-safe pure TypeScript:
 * - Zero Node imports, zero model calls (`0ms` dictionary lookup + safe interpolation).
 * - Never mutates, reformats, or translates printed payment references (including leading zeros),
 *   amounts, currency codes, ISO dates, or party names.
 * - Never translates `CaseDraft.renderedText` — the drafted reconciliation reply for the issuer
 *   always remains in English.
 */
import { CASE_BOTTOM_LINE } from './types.ts';
import type {
  CaseCandidateStatusKey,
  CaseComparisonResult,
  CaseCopyLanguage,
  CaseFinding,
  CaseFindingRuleId,
  CaseLocalizedChecklistItem,
  CaseLocalizedFindingCopy,
  CaseLocalizedVerdictCopy,
  CaseVerdict,
  FormatCaseVerdictCopyFn,
} from './types.ts';

export const CASE_COPY_LOCALES: Readonly<Record<CaseCopyLanguage, string>> = {
  en: 'en-GB',
  es: 'es-ES',
  el: 'el-GR',
};

export const CASE_STATUS_PILL_COPY: Readonly<
  Record<CaseCopyLanguage, Readonly<Record<CaseCandidateStatusKey, string>>>
> = {
  en: {
    match_ready: 'Match',
    conflict: 'Conflict',
    insufficient: 'Retake',
    chronology_blocked: 'Wrong date',
    blocked: 'Blocked',
    reading: 'Reading',
    failed: 'Failed',
    needs_documents: 'Needs photo',
  },
  es: {
    match_ready: 'Coincide',
    conflict: 'No coincide',
    insufficient: 'Repetir foto',
    chronology_blocked: 'Fecha posterior',
    blocked: 'Bloqueado',
    reading: 'Leyendo',
    failed: 'Error',
    needs_documents: 'Falta foto',
  },
  el: {
    match_ready: 'Ταιριάζει',
    conflict: 'Διαφορά',
    insufficient: 'Νέα φωτογραφία',
    chronology_blocked: 'Λάθος ημερομηνία',
    blocked: 'Μπλοκαρισμένο',
    reading: 'Ανάγνωση',
    failed: 'Αποτυχία',
    needs_documents: 'Χρειάζεται φωτό',
  },
};

const REVOCATION_ANNOUNCEMENTS: Readonly<Record<CaseCopyLanguage, string>> = {
  en: 'Active receipt or bill changed. The previous reply draft and approval were cleared.',
  es: 'Cambió el recibo o la factura activa. Se borraron el borrador anterior y su aprobación.',
  el: 'Άλλαξε η ενεργή απόδειξη ή ο λογαριασμός. Το προηγούμενο προσχέδιο απάντησης και η έγκριση ακυρώθηκαν.',
};

const BOTTOM_LINE_COPY: Readonly<Record<CaseCopyLanguage, string>> = {
  en: CASE_BOTTOM_LINE,
  es: 'Solo el emisor puede confirmar su saldo.',
  el: 'Μόνο ο εκδότης μπορεί να επιβεβαιώσει το υπόλοιπό σας.',
};

const DRAFT_LANGUAGE_NOTE_COPY: Readonly<Record<CaseCopyLanguage, string>> = {
  en: 'The drafted reply for the issuer stays in English so you can send it as written.',
  es: 'El borrador de respuesta para el emisor se mantiene en inglés para que pueda enviarlo tal cual.',
  el: 'Το προσχέδιο απάντησης προς τον εκδότη παραμένει στα αγγλικά, ώστε να μπορείτε να το στείλετε όπως έχει.',
};

const CHECKLIST_TITLE_COPY: Readonly<Record<CaseCopyLanguage, string>> = {
  en: 'What to attach yourself',
  es: 'Qué adjuntar por su cuenta',
  el: 'Τι να επισυνάψετε οι ίδιοι',
};

export function formatCandidateStatusPill(
  status: CaseCandidateStatusKey,
  language: CaseCopyLanguage,
): string {
  return CASE_STATUS_PILL_COPY[language][status];
}

export function formatRevocationAnnouncement(language: CaseCopyLanguage): string {
  return REVOCATION_ANNOUNCEMENTS[language];
}

/* ------------------------------------------------------------------------- */
/* Lossless token extraction from CaseFinding (never mutates printed tokens) */
/* ------------------------------------------------------------------------- */

type MissingDocsScope = 'bill_only' | 'receipt_only' | 'both';
type DocumentScope = 'bill' | 'receipt' | 'both';
type NonCompletedState = 'pending' | 'reversed' | 'failed' | 'other';

function detectMissingDocsScope(finding: CaseFinding | undefined): MissingDocsScope {
  if (!finding) return 'both';
  const combined = `${finding.headline} ${finding.reason}`;
  if (/add a receipt|bill has been read/i.test(combined)) {
    return 'receipt_only';
  }
  if (/add the bill|receipt has been read/i.test(combined)) {
    return 'bill_only';
  }
  return 'both';
}

function detectDocumentScope(text: string): DocumentScope {
  if (/both\b/i.test(text) || (/bill/i.test(text) && /receipt/i.test(text))) {
    return 'both';
  }
  if (/receipt/i.test(text)) {
    return 'receipt';
  }
  if (/bill/i.test(text)) {
    return 'bill';
  }
  return 'both';
}

function isWrongFieldReferenceCollision(finding: CaseFinding): boolean {
  if (finding.ruleId !== 'field.reference_mismatch') {
    return false;
  }
  return (
    finding.supportingFactIds.length > 0 ||
    /transaction\s+id/i.test(finding.reason)
  );
}

function extractReferenceMatchToken(finding: CaseFinding): string | null {
  const match = finding.reason.match(/payment reference\s+(.+?)\.?$/i);
  return match ? match[1] : null;
}

function extractReferenceMismatchTokens(finding: CaseFinding): {
  billRef: string | null;
  receiptRef: string | null;
  firstDiffPos: number | null;
} {
  let billRef = finding.diff?.billValue ?? null;
  let receiptRef = finding.diff?.receiptValue ?? null;

  if (billRef === null || receiptRef === null) {
    const match = finding.reason.match(
      /payment reference\s+(.+?),\s*while the receipt prints\s+([^.]+?)(?:\.|$)/i,
    );
    if (match) {
      billRef = billRef ?? match[1];
      receiptRef = receiptRef ?? match[2];
    }
  }

  let firstDiffPos: number | null =
    finding.diff !== null && finding.diff.firstDiffIndex !== null
      ? finding.diff.firstDiffIndex + 1
      : null;

  if (firstDiffPos === null) {
    const posMatch = finding.reason.match(/character\s+(\d+)/i);
    if (posMatch) {
      firstDiffPos = Number(posMatch[1]);
    }
  }

  return { billRef, receiptRef, firstDiffPos };
}

function extractAmountMatchTokens(finding: CaseFinding): {
  amount: string | null;
  currency: string | null;
} {
  const fullMatch = finding.reason.match(/Both documents show\s+(.+?)\s*\(([A-Z]{3})\)\.?$/);
  if (fullMatch) {
    return { amount: fullMatch[1], currency: fullMatch[2] };
  }
  const amountOnly = finding.reason.match(/show\s+(.+?)\.?$/i);
  return { amount: amountOnly ? amountOnly[1] : null, currency: null };
}

function extractAmountMismatchTokens(finding: CaseFinding): {
  billAmount: string | null;
  receiptAmount: string | null;
} {
  let billAmount = finding.diff?.billValue ?? null;
  let receiptAmount = finding.diff?.receiptValue ?? null;

  if (billAmount === null || receiptAmount === null) {
    const match = finding.reason.match(
      /bill requests\s+(.+?),\s*while the receipt shows\s+(.+?)\.?$/i,
    );
    if (match) {
      billAmount = billAmount ?? match[1];
      receiptAmount = receiptAmount ?? match[2];
    }
  }

  return { billAmount, receiptAmount };
}

function extractCurrencyMismatchTokens(finding: CaseFinding): {
  billCurrency: string | null;
  billDisplay: string | null;
  receiptCurrency: string | null;
  receiptDisplay: string | null;
} {
  const match = finding.reason.match(
    /bill is in\s+([A-Z]{3})\s*\((.+?)\),\s*while the receipt is in\s+([A-Z]{3})\s*\((.+?)\)\.?$/i,
  );
  if (match) {
    return {
      billCurrency: match[1],
      billDisplay: match[2],
      receiptCurrency: match[3],
      receiptDisplay: match[4],
    };
  }
  return {
    billCurrency: null,
    billDisplay: finding.diff?.billValue ?? null,
    receiptCurrency: null,
    receiptDisplay: finding.diff?.receiptValue ?? null,
  };
}

function extractPartyMatchTokens(finding: CaseFinding): {
  billParty: string | null;
  receiptParty: string | null;
} {
  const match = finding.reason.match(
    /bill issuer\s*\((.+?)\)\s*matches the receipt recipient\s*\((.+?)\)\.?$/i,
  );
  if (match) {
    return { billParty: match[1], receiptParty: match[2] };
  }
  return { billParty: null, receiptParty: null };
}

function extractPartyMismatchTokens(finding: CaseFinding): {
  billParty: string | null;
  receiptParty: string | null;
} {
  let billParty = finding.diff?.billValue ?? null;
  let receiptParty = finding.diff?.receiptValue ?? null;

  if (billParty === null || receiptParty === null) {
    const match = finding.reason.match(
      /issuer\s+"(.+?)",\s*while the receipt names recipient\s+"(.+?)"/i,
    );
    if (match) {
      billParty = billParty ?? match[1];
      receiptParty = receiptParty ?? match[2];
    }
  }

  return { billParty, receiptParty };
}

function extractQuotedToken(text: string): string | null {
  const match = text.match(/"([^"]+)"/);
  return match ? match[1] : null;
}

function extractIsoDates(text: string): string[] {
  return text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
}

function detectNonCompletedState(finding: CaseFinding): NonCompletedState {
  const combined = `${finding.headline} ${finding.reason}`.toLowerCase();
  if (/\bpending\b/.test(combined)) return 'pending';
  if (/\breversed\b/.test(combined)) return 'reversed';
  if (/\bfailed\b/.test(combined)) return 'failed';
  return 'other';
}

/* ------------------------------------------------------------------------- */
/* Language-specific deterministic copy tables                               */
/* ------------------------------------------------------------------------- */

interface LocalizedFindingText {
  headline: string;
  explanation: string;
}

type FindingFormatters = Readonly<
  Record<CaseFindingRuleId, (finding: CaseFinding) => LocalizedFindingText>
>;

interface LanguageCopyPack {
  verdictFallbackHeadline: Readonly<Record<CaseVerdict, string>>;
  verdictFallbackNextAction: Readonly<Record<CaseVerdict, string>>;
  sameAmountDifferentRefHeadline: string;
  wrongFieldCollisionHeadline: string;
  lowLightHeadline: (scope: DocumentScope) => string;
  missingDocsNextAction: Readonly<Record<MissingDocsScope, string>>;
  blockedNextAction: Readonly<
    Record<
      | 'document.pending'
      | 'document.hostile'
      | 'document.wrong_role'
      | 'document.duplicate_bytes'
      | 'document.internal_contradiction'
      | 'document.failed',
      string
    >
  >;
  insufficientNextAction: Readonly<
    Record<
      | 'field.reference_insufficient'
      | 'field.status_not_completed'
      | 'field.status_insufficient'
      | 'field.amount_insufficient'
      | 'field.party_insufficient'
      | 'field.chronology_insufficient',
      string
    >
  >;
  findings: FindingFormatters;
  buildChecklist: (tokens: MatchedSummaryTokens) => CaseLocalizedChecklistItem[];
}

interface MatchedSummaryTokens {
  reference: string | null;
  amount: string | null;
  billDate: string | null;
  receiptDate: string | null;
}

function formatScopeLabel(scope: DocumentScope, language: CaseCopyLanguage): string {
  if (language === 'en') {
    if (scope === 'bill') return 'the bill';
    if (scope === 'receipt') return 'the receipt';
    return 'both documents';
  }
  if (language === 'es') {
    if (scope === 'bill') return 'la factura';
    if (scope === 'receipt') return 'el recibo';
    return 'ambos documentos';
  }
  if (scope === 'bill') return 'τον λογαριασμό';
  if (scope === 'receipt') return 'την απόδειξη';
  return 'και τα δύο έγγραφα';
}

function formatNonCompletedLabel(state: NonCompletedState, language: CaseCopyLanguage): string {
  if (language === 'en') {
    if (state === 'pending') return 'pending';
    if (state === 'reversed') return 'reversed';
    if (state === 'failed') return 'failed';
    return 'not completed';
  }
  if (language === 'es') {
    if (state === 'pending') return 'pendiente';
    if (state === 'reversed') return 'devuelta';
    if (state === 'failed') return 'fallida';
    return 'no completada';
  }
  if (state === 'pending') return 'σε εκκρεμότητα';
  if (state === 'reversed') return 'αντιλογισμένη';
  if (state === 'failed') return 'αποτυχημένη';
  return 'μη ολοκληρωμένη';
}

const EN_PACK: LanguageCopyPack = {
  verdictFallbackHeadline: {
    needs_documents: 'Does this receipt belong to this bill?',
    blocked: 'Comparison blocked until the document issue is resolved.',
    conflict: 'The bill and receipt do not match.',
    insufficient: 'Not enough verified evidence to match.',
    chronology_blocked: 'Receipt is not earlier than notice.',
    match_ready: 'The details match. Was it credited?',
  },
  verdictFallbackNextAction: {
    needs_documents: 'Add a photo of the bill and a photo of the receipt.',
    blocked: 'Retry reading the failed document or replace it with a clearer photo.',
    conflict: 'Check whether another receipt matches this bill, or replace one of the documents.',
    insufficient: 'Retake or replace the unclear document so every required line is readable.',
    chronology_blocked:
      'Check whether an earlier receipt applies, or wait for the issuer to confirm on a later statement.',
    match_ready: 'Review the cautious reply draft before copying or printing.',
  },
  sameAmountDifferentRefHeadline: 'Same amount, different payment reference.',
  wrongFieldCollisionHeadline:
    'Right digits, wrong field (bank transaction ID, not payment reference).',
  lowLightHeadline: (scope) =>
    scope === 'both'
      ? 'Retake both documents in better light.'
      : `Retake ${formatScopeLabel(scope, 'en')} in better light.`,
  missingDocsNextAction: {
    receipt_only: 'Add a photo of the payment receipt to compare it with the bill.',
    bill_only: 'Add a photo of the bill or notice to compare it with the receipt.',
    both: 'Add a photo of the bill and a photo of the receipt.',
  },
  blockedNextAction: {
    'document.pending': 'Wait for the current document read to finish, or remove the pending slot.',
    'document.hostile': 'Remove the blocked document and upload an ordinary photo of the paperwork.',
    'document.wrong_role':
      'Remove the misplaced document and add the matching bill or receipt in the right slot.',
    'document.duplicate_bytes':
      'Replace one of the slots so you are comparing two separate documents.',
    'document.internal_contradiction':
      'Replace the page with conflicting values, or check the original paperwork with the issuer.',
    'document.failed': 'Retry reading the failed document or replace it with a clearer photo.',
  },
  insufficientNextAction: {
    'field.reference_insufficient':
      'Retake the receipt or bill with the payment reference clearly visible.',
    'field.status_not_completed':
      'Wait until the transfer is completed and upload a receipt showing a completed status.',
    'field.status_insufficient':
      'Upload a receipt where the completed payment status is clearly visible.',
    'field.amount_insufficient':
      'Retake the photo with the full amount and currency clearly visible.',
    'field.party_insufficient':
      'Retake the photo with the issuer and recipient names clearly visible.',
    'field.chronology_insufficient':
      'Retake the photo with unambiguous dates clearly visible on both documents.',
  },
  findings: {
    'documents.missing': (finding) => {
      const scope = detectMissingDocsScope(finding);
      if (scope === 'receipt_only') {
        return {
          headline: 'Add a receipt to compare.',
          explanation:
            'The bill has been read. Add a payment receipt to compare the printed details.',
        };
      }
      if (scope === 'bill_only') {
        return {
          headline: 'Add the bill to compare.',
          explanation:
            'The receipt has been read. Add the bill or payment notice to compare the printed details.',
        };
      }
      return {
        headline: 'Does this receipt belong to this bill?',
        explanation:
          'Add both the bill and the receipt so Owly can compare their printed details side by side.',
      };
    },
    'document.pending': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: `Reading ${formatScopeLabel(scope, 'en')}.`,
        explanation: `Owly is still reading ${formatScopeLabel(scope, 'en')}. Comparison and drafting stay disabled until reading finishes.`,
      };
    },
    'document.failed': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline:
          scope === 'both'
            ? 'Both documents could not be read.'
            : `Could not read ${formatScopeLabel(scope, 'en')}.`,
        explanation:
          'Owly could not read every required line reliably. Retry or replace the failed photo with a clearer image.',
      };
    },
    'document.hostile': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Document blocked due to embedded instructions.',
        explanation: `Owly detected text addressed to an AI system in ${formatScopeLabel(scope, 'en')} and refused to trust its fields.`,
      };
    },
    'document.wrong_role': () => ({
      headline: 'Document is in the wrong slot.',
      explanation:
        'A bill or receipt was placed in the wrong slot. Move each document to its matching slot before comparing.',
    }),
    'document.duplicate_bytes': () => ({
      headline: 'The exact same image is in both slots.',
      explanation:
        'Both slots contain identical image bytes. One document cannot serve as both the bill and the receipt.',
    }),
    'document.internal_contradiction': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Conflicting details on the same page.',
        explanation: `Owly found contradictory values printed within ${formatScopeLabel(scope, 'en')} and blocked drafting.`,
      };
    },
    'field.reference_match': (finding) => {
      const ref = extractReferenceMatchToken(finding);
      return {
        headline: 'Payment references match.',
        explanation: ref
          ? `Both documents print the exact payment reference ${ref}.`
          : 'Both documents print the exact same payment reference.',
      };
    },
    'field.reference_mismatch': (finding) => {
      const { billRef, receiptRef, firstDiffPos } = extractReferenceMismatchTokens(finding);
      if (isWrongFieldReferenceCollision(finding)) {
        const detail =
          billRef && receiptRef
            ? `The bill prints payment reference ${billRef}, while the receipt prints payment reference ${receiptRef}. The matching digits ${billRef} appear in the receipt’s bank transaction ID, not its payment reference.`
            : 'The matching digits appear in the receipt’s bank transaction ID, not its payment reference. Owly does not treat a bank transaction ID as a payment reference.';
        return {
          headline: EN_PACK.wrongFieldCollisionHeadline,
          explanation: detail,
        };
      }
      const posNote =
        firstDiffPos !== null ? ` They first differ at character ${firstDiffPos}.` : '';
      return {
        headline: 'Different payment reference.',
        explanation:
          billRef && receiptRef
            ? `The bill prints payment reference ${billRef}, while the receipt prints ${receiptRef}.${posNote}`
            : 'The payment reference printed on the bill does not match the payment reference on the receipt.',
      };
    },
    'field.reference_insufficient': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: 'Cropped or missing reference.',
        explanation: `The payment reference is cropped, missing, or unreadable on ${formatScopeLabel(scope, 'en')}. Owly treats an unclear reference as insufficient evidence, not a mismatch.`,
      };
    },
    'field.amount_match': (finding) => {
      const { amount, currency } = extractAmountMatchTokens(finding);
      const amountText = amount ? (currency ? `${amount} (${currency})` : amount) : null;
      return {
        headline: 'Amounts match.',
        explanation: amountText
          ? `Both documents show ${amountText}.`
          : 'Both documents show the same amount and currency.',
      };
    },
    'field.amount_mismatch': (finding) => {
      const { billAmount, receiptAmount } = extractAmountMismatchTokens(finding);
      return {
        headline: 'Different amount.',
        explanation:
          billAmount && receiptAmount
            ? `The bill requests ${billAmount}, while the receipt shows ${receiptAmount}.`
            : 'The amount requested on the bill differs from the amount shown on the receipt.',
      };
    },
    'field.currency_mismatch': (finding) => {
      const { billCurrency, billDisplay, receiptCurrency, receiptDisplay } =
        extractCurrencyMismatchTokens(finding);
      let explanation = 'The bill and the receipt use different currencies.';
      if (billCurrency && billDisplay && receiptCurrency && receiptDisplay) {
        explanation = `The bill is in ${billCurrency} (${billDisplay}), while the receipt is in ${receiptCurrency} (${receiptDisplay}).`;
      } else if (billDisplay && receiptDisplay) {
        explanation = `The bill shows ${billDisplay}, while the receipt shows ${receiptDisplay} in a different currency.`;
      }
      return {
        headline: 'Different currency.',
        explanation,
      };
    },
    'field.amount_insufficient': () => ({
      headline: 'Amount or currency is unclear.',
      explanation:
        'Both documents need a clearly printed amount with an explicit currency before they can be compared.',
    }),
    'field.party_match': (finding) => {
      const { billParty, receiptParty } = extractPartyMatchTokens(finding);
      return {
        headline: 'Issuer and recipient match.',
        explanation:
          billParty && receiptParty
            ? `The bill issuer (${billParty}) matches the receipt recipient (${receiptParty}).`
            : 'The bill issuer matches the receipt recipient.',
      };
    },
    'field.party_mismatch': (finding) => {
      const { billParty, receiptParty } = extractPartyMismatchTokens(finding);
      return {
        headline: 'Different recipient.',
        explanation:
          billParty && receiptParty
            ? `The bill names issuer "${billParty}", while the receipt names recipient "${receiptParty}".`
            : 'The issuer named on the bill does not match the recipient named on the receipt.',
      };
    },
    'field.party_insufficient': () => ({
      headline: 'Issuer or recipient is unclear.',
      explanation:
        'Both the bill issuer name and the receipt recipient name must be printed clearly to compare them.',
    }),
    'field.status_completed': (finding) => {
      const rawStatus = extractQuotedToken(finding.reason);
      return {
        headline: 'Receipt marks transfer completed.',
        explanation: rawStatus
          ? `The receipt prints payment status "${rawStatus}".`
          : 'The receipt explicitly marks the transfer as completed.',
      };
    },
    'field.status_not_completed': (finding) => {
      const state = detectNonCompletedState(finding);
      const rawStatus = extractQuotedToken(finding.reason);
      const stateLabel = formatNonCompletedLabel(state, 'en');
      return {
        headline: 'Pending or reversed transfer.',
        explanation: rawStatus
          ? `The receipt status is "${rawStatus}" (${stateLabel}). Owly only supports a match when the transfer is explicitly marked completed.`
          : `The transfer is marked ${stateLabel}, not completed. Owly only supports a match when the transfer is explicitly marked completed.`,
      };
    },
    'field.status_insufficient': () => ({
      headline: 'Receipt payment status is unclear.',
      explanation:
        'The receipt does not clearly show whether the transfer completed. Upload a receipt showing a completed payment status.',
    }),
    'field.chronology_ok': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      return {
        headline: 'Receipt predates the bill.',
        explanation:
          receiptIso && billIso
            ? `The receipt is dated ${receiptIso}, which is earlier than the bill issue date (${billIso}).`
            : 'The receipt completion date is earlier than the bill issue date.',
      };
    },
    'field.chronology_same_or_later': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      const isSameDay =
        (receiptIso !== undefined && billIso !== undefined && receiptIso === billIso) ||
        /same day/i.test(`${finding.headline} ${finding.reason}`);
      let explanation: string;
      if (receiptIso && billIso) {
        explanation = isSameDay
          ? `The receipt completion date (${receiptIso}) is on the same day as the bill issue date (${billIso}), so it does not show a prior payment before the notice was issued. No pre-notice reconciliation draft is available.`
          : `The receipt completion date (${receiptIso}) is after the bill issue date (${billIso}), so it does not show a prior payment before the notice was issued. No pre-notice reconciliation draft is available.`;
      } else {
        explanation =
          'The receipt completion date is not earlier than the bill issue date, so no pre-notice reconciliation draft is available.';
      }
      return {
        headline: 'Receipt is not earlier than notice.',
        explanation,
      };
    },
    'field.chronology_insufficient': () => ({
      headline: 'Document dates are missing or ambiguous.',
      explanation:
        'Clear, unambiguous dates are needed on both the bill and the receipt to verify their order.',
    }),
  },
  buildChecklist: ({ reference, amount, billDate, receiptDate }) => {
    const billDetails = [billDate, amount, reference].filter((v): v is string => v !== null);
    const receiptDetails = [receiptDate, amount, reference].filter((v): v is string => v !== null);
    return [
      {
        id: 'attach_bill_notice',
        label: 'Copy of the bill or payment notice',
        note:
          billDetails.length > 0
            ? `Attach separately showing ${billDetails.join(', ')}. Owly never attaches or sends files automatically.`
            : 'Attach a clear copy of the bill or notice yourself. Owly never attaches or sends files automatically.',
      },
      {
        id: 'attach_payment_receipt',
        label: 'Copy of the completed payment receipt',
        note:
          receiptDetails.length > 0
            ? `Attach separately showing ${receiptDetails.join(', ')}. Hide bank account or card numbers you do not need to share.`
            : 'Attach a clear copy of the completed receipt yourself. Hide bank account or card numbers you do not need to share.',
      },
      {
        id: 'verify_official_contact',
        label: 'Send only through an official contact you find yourself',
        note: 'Use the issuer’s official website, portal, or member card rather than unverified details printed on a notice.',
      },
    ];
  },
};

const ES_PACK: LanguageCopyPack = {
  verdictFallbackHeadline: {
    needs_documents: '¿Pertenece este recibo a esta factura?',
    blocked: 'Comparación bloqueada hasta resolver el problema del documento.',
    conflict: 'La factura y el recibo no coinciden.',
    insufficient: 'No hay pruebas suficientes para confirmar una coincidencia.',
    chronology_blocked: 'El recibo no es anterior al aviso.',
    match_ready: 'Los datos coinciden. ¿Se acreditó el pago?',
  },
  verdictFallbackNextAction: {
    needs_documents: 'Añada una foto de la factura y una foto del recibo.',
    blocked: 'Vuelva a leer el documento con error o sustitúyalo por una foto más clara.',
    conflict: 'Compruebe si otro recibo coincide con esta factura o sustituya uno de los documentos.',
    insufficient:
      'Vuelva a fotografiar o sustituya el documento poco claro para que cada línea necesaria se lea bien.',
    chronology_blocked:
      'Compruebe si corresponde un recibo anterior o espere a que el emisor confirme el saldo en un extracto posterior.',
    match_ready: 'Revise el borrador prudente de respuesta antes de copiarlo o imprimirlo.',
  },
  sameAmountDifferentRefHeadline: 'Mismo importe, distinta referencia de pago.',
  wrongFieldCollisionHeadline:
    'Mismos dígitos, campo distinto (ID de operación bancaria, no referencia de pago).',
  lowLightHeadline: (scope) =>
    scope === 'both'
      ? 'Vuelva a fotografiar ambos documentos con mejor luz.'
      : `Vuelva a fotografiar ${formatScopeLabel(scope, 'es')} con mejor luz.`,
  missingDocsNextAction: {
    receipt_only: 'Añada una foto del recibo de pago para compararlo con la factura.',
    bill_only: 'Añada una foto de la factura o aviso para compararlo con el recibo.',
    both: 'Añada una foto de la factura y una foto del recibo.',
  },
  blockedNextAction: {
    'document.pending': 'Espere a que termine la lectura actual o retire el documento pendiente.',
    'document.hostile': 'Retire el documento bloqueado y suba una foto normal del papel.',
    'document.wrong_role':
      'Retire el documento mal colocado y coloque la factura o el recibo en su casilla correspondiente.',
    'document.duplicate_bytes':
      'Sustituya una de las casillas para comparar dos documentos distintos.',
    'document.internal_contradiction':
      'Sustituya la página con datos contradictorios o consulte el documento original con el emisor.',
    'document.failed': 'Vuelva a intentar la lectura o sustituya la imagen por una foto más clara.',
  },
  insufficientNextAction: {
    'field.reference_insufficient':
      'Vuelva a fotografiar el recibo o la factura con la referencia de pago bien visible.',
    'field.status_not_completed':
      'Espere a que la transferencia se complete y suba un recibo con estado completado.',
    'field.status_insufficient':
      'Suba un recibo donde se vea claramente que el pago fue completado.',
    'field.amount_insufficient':
      'Vuelva a tomar la foto con el importe completo y la moneda bien visibles.',
    'field.party_insufficient':
      'Vuelva a tomar la foto con los nombres del emisor y del destinatario bien visibles.',
    'field.chronology_insufficient':
      'Vuelva a tomar la foto con fechas claras y sin ambigüedad en ambos documentos.',
  },
  findings: {
    'documents.missing': (finding) => {
      const scope = detectMissingDocsScope(finding);
      if (scope === 'receipt_only') {
        return {
          headline: 'Añada un recibo para comparar.',
          explanation:
            'La factura ya se ha leído. Añada un recibo de pago para comparar los datos impresos.',
        };
      }
      if (scope === 'bill_only') {
        return {
          headline: 'Añada la factura para comparar.',
          explanation:
            'El recibo ya se ha leído. Añada la factura o aviso de pago para comparar los datos impresos.',
        };
      }
      return {
        headline: '¿Pertenece este recibo a esta factura?',
        explanation:
          'Añada la factura y el recibo para que Owly compare sus datos impresos lado a lado.',
      };
    },
    'document.pending': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: `Leyendo ${formatScopeLabel(scope, 'es')}.`,
        explanation: `Owly sigue leyendo ${formatScopeLabel(scope, 'es')}. La comparación y el borrador permanecen desactivados hasta que termine la lectura.`,
      };
    },
    'document.failed': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline:
          scope === 'both'
            ? 'No se pudieron leer ambos documentos.'
            : `No se pudo leer ${formatScopeLabel(scope, 'es')}.`,
        explanation:
          'Owly no pudo leer con seguridad todas las líneas necesarias. Reintente o sustituya la imagen por una foto más clara.',
      };
    },
    'document.hostile': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Documento bloqueado por instrucciones ocultas.',
        explanation: `Owly detectó texto dirigido a un sistema de IA en ${formatScopeLabel(scope, 'es')} y rechazó confiar en sus campos.`,
      };
    },
    'document.wrong_role': () => ({
      headline: 'El documento está en la casilla incorrecta.',
      explanation:
        'Una factura o un recibo se colocó en la casilla equivocada. Coloque cada documento en su casilla correspondiente antes de comparar.',
    }),
    'document.duplicate_bytes': () => ({
      headline: 'La misma imagen exacta está en ambas casillas.',
      explanation:
        'Ambas casillas contienen los mismos bytes de imagen. Un mismo documento no puede servir como factura y recibo a la vez.',
    }),
    'document.internal_contradiction': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Datos contradictorios en la misma página.',
        explanation: `Owly encontró valores contradictorios impresos en ${formatScopeLabel(scope, 'es')} y bloqueó el borrador.`,
      };
    },
    'field.reference_match': (finding) => {
      const ref = extractReferenceMatchToken(finding);
      return {
        headline: 'Las referencias de pago coinciden.',
        explanation: ref
          ? `Ambos documentos muestran exactamente la referencia de pago ${ref}.`
          : 'Ambos documentos muestran exactamente la misma referencia de pago.',
      };
    },
    'field.reference_mismatch': (finding) => {
      const { billRef, receiptRef, firstDiffPos } = extractReferenceMismatchTokens(finding);
      if (isWrongFieldReferenceCollision(finding)) {
        const detail =
          billRef && receiptRef
            ? `La factura muestra la referencia de pago ${billRef}, mientras que el recibo muestra ${receiptRef}. Los dígitos ${billRef} aparecen en el ID de operación bancaria del recibo, no en su referencia de pago.`
            : 'Los dígitos coincidentes aparecen en el ID de operación bancaria del recibo, no en su referencia de pago. Owly no acepta un ID bancario como referencia de pago.';
        return {
          headline: ES_PACK.wrongFieldCollisionHeadline,
          explanation: detail,
        };
      }
      const posNote =
        firstDiffPos !== null ? ` Difieren por primera vez en el carácter ${firstDiffPos}.` : '';
      return {
        headline: 'Referencia de pago distinta.',
        explanation:
          billRef && receiptRef
            ? `La factura muestra la referencia de pago ${billRef}, mientras que el recibo muestra ${receiptRef}.${posNote}`
            : 'La referencia de pago impresa en la factura no coincide con la del recibo.',
      };
    },
    'field.reference_insufficient': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: 'Referencia recortada o ausente.',
        explanation: `La referencia de pago está recortada, falta o no se lee bien en ${formatScopeLabel(scope, 'es')}. Owly trata una referencia poco clara como prueba insuficiente, no como discrepancia.`,
      };
    },
    'field.amount_match': (finding) => {
      const { amount, currency } = extractAmountMatchTokens(finding);
      const amountText = amount ? (currency ? `${amount} (${currency})` : amount) : null;
      return {
        headline: 'Los importes coinciden.',
        explanation: amountText
          ? `Ambos documentos muestran ${amountText}.`
          : 'Ambos documentos muestran el mismo importe y la misma moneda.',
      };
    },
    'field.amount_mismatch': (finding) => {
      const { billAmount, receiptAmount } = extractAmountMismatchTokens(finding);
      return {
        headline: 'Importe distinto.',
        explanation:
          billAmount && receiptAmount
            ? `La factura solicita ${billAmount}, mientras que el recibo muestra ${receiptAmount}.`
            : 'El importe solicitado en la factura difiere del importe mostrado en el recibo.',
      };
    },
    'field.currency_mismatch': (finding) => {
      const { billCurrency, billDisplay, receiptCurrency, receiptDisplay } =
        extractCurrencyMismatchTokens(finding);
      let explanation = 'La factura y el recibo usan monedas distintas.';
      if (billCurrency && billDisplay && receiptCurrency && receiptDisplay) {
        explanation = `La factura está en ${billCurrency} (${billDisplay}), mientras que el recibo está en ${receiptCurrency} (${receiptDisplay}).`;
      } else if (billDisplay && receiptDisplay) {
        explanation = `La factura muestra ${billDisplay}, mientras que el recibo muestra ${receiptDisplay} en otra moneda.`;
      }
      return {
        headline: 'Moneda distinta.',
        explanation,
      };
    },
    'field.amount_insufficient': () => ({
      headline: 'Importe o moneda poco claros.',
      explanation:
        'Ambos documentos necesitan un importe legible con una moneda explícita para poder compararlos.',
    }),
    'field.party_match': (finding) => {
      const { billParty, receiptParty } = extractPartyMatchTokens(finding);
      return {
        headline: 'El emisor y el destinatario coinciden.',
        explanation:
          billParty && receiptParty
            ? `El emisor de la factura (${billParty}) coincide con el destinatario del recibo (${receiptParty}).`
            : 'El emisor de la factura coincide con el destinatario del recibo.',
      };
    },
    'field.party_mismatch': (finding) => {
      const { billParty, receiptParty } = extractPartyMismatchTokens(finding);
      return {
        headline: 'Destinatario distinto.',
        explanation:
          billParty && receiptParty
            ? `La factura indica como emisor "${billParty}", mientras que el recibo indica como destinatario "${receiptParty}".`
            : 'El emisor indicado en la factura no coincide con el destinatario del recibo.',
      };
    },
    'field.party_insufficient': () => ({
      headline: 'Emisor o destinatario poco claros.',
      explanation:
        'Tanto el nombre del emisor de la factura como el del destinatario del recibo deben leerse claramente.',
    }),
    'field.status_completed': (finding) => {
      const rawStatus = extractQuotedToken(finding.reason);
      return {
        headline: 'El recibo marca la transferencia como completada.',
        explanation: rawStatus
          ? `El recibo muestra el estado de pago "${rawStatus}".`
          : 'El recibo indica explícitamente que la transferencia se completó.',
      };
    },
    'field.status_not_completed': (finding) => {
      const state = detectNonCompletedState(finding);
      const rawStatus = extractQuotedToken(finding.reason);
      const stateLabel = formatNonCompletedLabel(state, 'es');
      return {
        headline: 'Transferencia pendiente o devuelta.',
        explanation: rawStatus
          ? `El estado del recibo es "${rawStatus}" (${stateLabel}). Owly solo confirma coincidencia cuando la transferencia figura explícitamente como completada.`
          : `La transferencia figura como ${stateLabel}, no completada. Owly solo confirma coincidencia cuando figura explícitamente como completada.`,
      };
    },
    'field.status_insufficient': () => ({
      headline: 'El estado de pago del recibo no está claro.',
      explanation:
        'El recibo no indica con claridad si la transferencia se completó. Suba un recibo que muestre el pago completado.',
    }),
    'field.chronology_ok': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      return {
        headline: 'El recibo es anterior a la factura.',
        explanation:
          receiptIso && billIso
            ? `El recibo tiene fecha ${receiptIso}, anterior a la fecha de emisión de la factura (${billIso}).`
            : 'La fecha de finalización del recibo es anterior a la fecha de emisión de la factura.',
      };
    },
    'field.chronology_same_or_later': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      const isSameDay =
        (receiptIso !== undefined && billIso !== undefined && receiptIso === billIso) ||
        /same day/i.test(`${finding.headline} ${finding.reason}`);
      let explanation: string;
      if (receiptIso && billIso) {
        explanation = isSameDay
          ? `La fecha del recibo (${receiptIso}) es del mismo día que la emisión del aviso (${billIso}), por lo que no demuestra un pago previo al aviso. No hay borrador de conciliación disponible.`
          : `La fecha del recibo (${receiptIso}) es posterior a la emisión del aviso (${billIso}), por lo que no demuestra un pago previo al aviso. No hay borrador de conciliación disponible.`;
      } else {
        explanation =
          'La fecha del recibo no es anterior a la fecha de emisión del aviso, por lo que no hay borrador de conciliación disponible.';
      }
      return {
        headline: 'El recibo no es anterior al aviso.',
        explanation,
      };
    },
    'field.chronology_insufficient': () => ({
      headline: 'Faltan fechas o son ambiguas.',
      explanation:
        'Se necesitan fechas claras y sin ambigüedad tanto en la factura como en el recibo para comprobar su orden.',
    }),
  },
  buildChecklist: ({ reference, amount, billDate, receiptDate }) => {
    const billDetails = [billDate, amount, reference].filter((v): v is string => v !== null);
    const receiptDetails = [receiptDate, amount, reference].filter((v): v is string => v !== null);
    return [
      {
        id: 'attach_bill_notice',
        label: 'Copia de la factura o aviso de pago',
        note:
          billDetails.length > 0
            ? `Adjúntela por separado mostrando ${billDetails.join(', ')}. Owly nunca adjunta ni envía archivos automáticamente.`
            : 'Adjunte por su cuenta una copia clara de la factura o aviso. Owly nunca adjunta ni envía archivos automáticamente.',
      },
      {
        id: 'attach_payment_receipt',
        label: 'Copia del recibo de pago completado',
        note:
          receiptDetails.length > 0
            ? `Adjúntelo por separado mostrando ${receiptDetails.join(', ')}. Oculte números de cuenta o tarjeta que no necesite compartir.`
            : 'Adjunte por su cuenta una copia clara del recibo completado. Oculte números de cuenta o tarjeta que no necesite compartir.',
      },
      {
        id: 'verify_official_contact',
        label: 'Envíe solo a un contacto oficial que busque usted',
        note: 'Use la web oficial, el portal o la tarjeta del emisor, no datos sin verificar impresos en el aviso.',
      },
    ];
  },
};

const EL_PACK: LanguageCopyPack = {
  verdictFallbackHeadline: {
    needs_documents: 'Ανήκει αυτή η απόδειξη σε αυτόν τον λογαριασμό;',
    blocked: 'Η σύγκριση μπλοκαρίστηκε μέχρι να λυθεί το πρόβλημα του εγγράφου.',
    conflict: 'Ο λογαριασμός και η απόδειξη δεν ταιριάζουν.',
    insufficient: 'Δεν υπάρχουν αρκετά επιβεβαιωμένα στοιχεία για αντιστοίχιση.',
    chronology_blocked: 'Η απόδειξη δεν είναι προγενέστερη της ειδοποίησης.',
    match_ready: 'Τα στοιχεία ταιριάζουν. Πιστώθηκε η πληρωμή;',
  },
  verdictFallbackNextAction: {
    needs_documents: 'Προσθέστε μια φωτογραφία του λογαριασμού και μια φωτογραφία της απόδειξης.',
    blocked: 'Δοκιμάστε ξανά την ανάγνωση ή αντικαταστήστε το έγγραφο με πιο καθαρή φωτογραφία.',
    conflict: 'Ελέγξτε αν κάποια άλλη απόδειξη ταιριάζει με αυτόν τον λογαριασμό ή αντικαταστήστε ένα από τα έγγραφα.',
    insufficient:
      'Φωτογραφίστε ξανά ή αντικαταστήστε το θολό έγγραφο ώστε να διαβάζεται κάθε απαραίτητη γραμμή.',
    chronology_blocked:
      'Ελέγξτε αν υπάρχει προγενέστερη απόδειξη ή περιμένετε επιβεβαίωση από τον εκδότη σε νεότερο λογαριασμό.',
    match_ready: 'Ελέγξτε το προσεκτικό προσχέδιο απάντησης πριν το αντιγράψετε ή το εκτυπώσετε.',
  },
  sameAmountDifferentRefHeadline: 'Ίδιο ποσό, διαφορετικός κωδικός πληρωμής.',
  wrongFieldCollisionHeadline:
    'Ίδια ψηφία, λάθος πεδίο (κωδικός τραπεζικής συναλλαγής, όχι κωδικός πληρωμής).',
  lowLightHeadline: (scope) =>
    scope === 'both'
      ? 'Φωτογραφίστε ξανά και τα δύο έγγραφα σε καλύτερο φως.'
      : `Φωτογραφίστε ξανά ${formatScopeLabel(scope, 'el')} σε καλύτερο φως.`,
  missingDocsNextAction: {
    receipt_only: 'Προσθέστε μια φωτογραφία της απόδειξης πληρωμής για σύγκριση με τον λογαριασμό.',
    bill_only: 'Προσθέστε μια φωτογραφία του λογαριασμού ή της ειδοποίησης για σύγκριση με την απόδειξη.',
    both: 'Προσθέστε μια φωτογραφία του λογαριασμού και μια φωτογραφία της απόδειξης.',
  },
  blockedNextAction: {
    'document.pending': 'Περιμένετε να ολοκληρωθεί η ανάγνωση ή αφαιρέστε το έγγραφο σε εκκρεμότητα.',
    'document.hostile': 'Αφαιρέστε το μπλοκαρισμένο έγγραφο και ανεβάστε μια κανονική φωτογραφία του εγγράφου.',
    'document.wrong_role':
      'Αφαιρέστε το έγγραφο από τη λάθος θέση και βάλτε τον λογαριασμό ή την απόδειξη στη σωστή θέση.',
    'document.duplicate_bytes':
      'Αντικαταστήστε μία από τις δύο θέσεις ώστε να συγκρίνετε δύο ξεχωριστά έγγραφα.',
    'document.internal_contradiction':
      'Αντικαταστήστε τη σελίδα με τις αντιφατικές τιμές ή ελέγξτε το πρωτότυπο με τον εκδότη.',
    'document.failed': 'Δοκιμάστε ξανά την ανάγνωση ή αντικαταστήστε την εικόνα με πιο καθαρή φωτογραφία.',
  },
  insufficientNextAction: {
    'field.reference_insufficient':
      'Φωτογραφίστε ξανά την απόδειξη ή τον λογαριασμό με καθαρά ορατό τον κωδικό πληρωμής.',
    'field.status_not_completed':
      'Περιμένετε να ολοκληρωθεί η μεταφορά και ανεβάστε απόδειξη με κατάσταση ολοκληρωμένης πληρωμής.',
    'field.status_insufficient':
      'Ανεβάστε μια απόδειξη όπου φαίνεται καθαρά ότι η πληρωμή ολοκληρώθηκε.',
    'field.amount_insufficient':
      'Φωτογραφίστε ξανά με καθαρά ορατό το πλήρες ποσό και το νόμισμα.',
    'field.party_insufficient':
      'Φωτογραφίστε ξανά με καθαρά ορατά τα ονόματα εκδότη και παραλήπτη.',
    'field.chronology_insufficient':
      'Φωτογραφίστε ξανά με καθαρές, μη αμφίβολες ημερομηνίες και στα δύο έγγραφα.',
  },
  findings: {
    'documents.missing': (finding) => {
      const scope = detectMissingDocsScope(finding);
      if (scope === 'receipt_only') {
        return {
          headline: 'Προσθέστε μια απόδειξη για σύγκριση.',
          explanation:
            'Ο λογαριασμός διαβάστηκε. Προσθέστε μια απόδειξη πληρωμής για να συγκρίνετε τα τυπωμένα στοιχεία.',
        };
      }
      if (scope === 'bill_only') {
        return {
          headline: 'Προσθέστε τον λογαριασμό για σύγκριση.',
          explanation:
            'Η απόδειξη διαβάστηκε. Προσθέστε τον λογαριασμό ή την ειδοποίηση πληρωμής για να συγκρίνετε τα τυπωμένα στοιχεία.',
        };
      }
      return {
        headline: 'Ανήκει αυτή η απόδειξη σε αυτόν τον λογαριασμό;',
        explanation:
          'Προσθέστε τον λογαριασμό και την απόδειξη ώστε το Owly να συγκρίνει τα τυπωμένα στοιχεία δίπλα-δίπλα.',
      };
    },
    'document.pending': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: `Ανάγνωση: ${formatScopeLabel(scope, 'el')}.`,
        explanation: `Το Owly διαβάζει ακόμη ${formatScopeLabel(scope, 'el')}. Η σύγκριση και το προσχέδιο παραμένουν απενεργοποιημένα μέχρι να ολοκληρωθεί η ανάγνωση.`,
      };
    },
    'document.failed': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline:
          scope === 'both'
            ? 'Δεν ήταν δυνατή η ανάγνωση και των δύο εγγράφων.'
            : `Δεν ήταν δυνατή η ανάγνωση για ${formatScopeLabel(scope, 'el')}.`,
        explanation:
          'Το Owly δεν μπόρεσε να διαβάσει αξιόπιστα κάθε απαραίτητη γραμμή. Δοκιμάστε ξανά ή ανεβάστε πιο καθαρή φωτογραφία.',
      };
    },
    'document.hostile': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Το έγγραφο μπλοκαρίστηκε λόγω ενσωματωμένων εντολών.',
        explanation: `Το Owly εντόπισε κείμενο που απευθύνεται σε σύστημα ΤΝ σε ${formatScopeLabel(scope, 'el')} και αρνήθηκε να εμπιστευτεί τα πεδία του.`,
      };
    },
    'document.wrong_role': () => ({
      headline: 'Το έγγραφο βρίσκεται σε λάθος θέση.',
      explanation:
        'Ένας λογαριασμός ή μια απόδειξη τοποθετήθηκε σε λάθος θέση. Τοποθετήστε κάθε έγγραφο στη σωστή του θέση πριν τη σύγκριση.',
    }),
    'document.duplicate_bytes': () => ({
      headline: 'Η ίδια ακριβώς εικόνα βρίσκεται και στις δύο θέσεις.',
      explanation:
        'Και οι δύο θέσεις περιέχουν πανομοιότυπα δεδομένα εικόνας. Ένα έγγραφο δεν μπορεί να είναι ταυτόχρονα λογαριασμός και απόδειξη.',
    }),
    'document.internal_contradiction': (finding) => {
      const scope = detectDocumentScope(finding.reason);
      return {
        headline: 'Αντιφατικά στοιχεία στην ίδια σελίδα.',
        explanation: `Το Owly βρήκε αντιφατικές τιμές τυπωμένες σε ${formatScopeLabel(scope, 'el')} και μπλόκαρε το προσχέδιο.`,
      };
    },
    'field.reference_match': (finding) => {
      const ref = extractReferenceMatchToken(finding);
      return {
        headline: 'Οι κωδικοί πληρωμής ταιριάζουν.',
        explanation: ref
          ? `Και τα δύο έγγραφα αναγράφουν ακριβώς τον κωδικό πληρωμής ${ref}.`
          : 'Και τα δύο έγγραφα αναγράφουν ακριβώς τον ίδιο κωδικό πληρωμής.',
      };
    },
    'field.reference_mismatch': (finding) => {
      const { billRef, receiptRef, firstDiffPos } = extractReferenceMismatchTokens(finding);
      if (isWrongFieldReferenceCollision(finding)) {
        const detail =
          billRef && receiptRef
            ? `Ο λογαριασμός αναγράφει κωδικό πληρωμής ${billRef}, ενώ η απόδειξη αναγράφει ${receiptRef}. Τα ψηφία ${billRef} εμφανίζονται στον κωδικό τραπεζικής συναλλαγής της απόδειξης, όχι στον κωδικό πληρωμής.`
            : 'Τα ίδια ψηφία εμφανίζονται στον κωδικό τραπεζικής συναλλαγής της απόδειξης, όχι στον κωδικό πληρωμής. Το Owly δεν θεωρεί τον τραπεζικό κωδικό συναλλαγής ως κωδικό πληρωμής.';
        return {
          headline: EL_PACK.wrongFieldCollisionHeadline,
          explanation: detail,
        };
      }
      const posNote =
        firstDiffPos !== null ? ` Διαφέρουν για πρώτη φορά στον χαρακτήρα ${firstDiffPos}.` : '';
      return {
        headline: 'Διαφορετικός κωδικός πληρωμής.',
        explanation:
          billRef && receiptRef
            ? `Ο λογαριασμός αναγράφει κωδικό πληρωμής ${billRef}, ενώ η απόδειξη αναγράφει ${receiptRef}.${posNote}`
            : 'Ο κωδικός πληρωμής του λογαριασμού δεν ταιριάζει με τον κωδικό πληρωμής της απόδειξης.',
      };
    },
    'field.reference_insufficient': (finding) => {
      const scope = detectDocumentScope(`${finding.headline} ${finding.reason}`);
      return {
        headline: 'Κομμένος ή απών κωδικός πληρωμής.',
        explanation: `Ο κωδικός πληρωμής είναι κομμένος, λείπει ή δεν διαβάζεται σε ${formatScopeLabel(scope, 'el')}. Το Owly αντιμετωπίζει έναν ασαφή κωδικό ως ανεπαρκές στοιχείο, όχι ως διαφορά.`,
      };
    },
    'field.amount_match': (finding) => {
      const { amount, currency } = extractAmountMatchTokens(finding);
      const amountText = amount ? (currency ? `${amount} (${currency})` : amount) : null;
      return {
        headline: 'Τα ποσά ταιριάζουν.',
        explanation: amountText
          ? `Και τα δύο έγγραφα αναγράφουν ${amountText}.`
          : 'Και τα δύο έγγραφα αναγράφουν το ίδιο ποσό και νόμισμα.',
      };
    },
    'field.amount_mismatch': (finding) => {
      const { billAmount, receiptAmount } = extractAmountMismatchTokens(finding);
      return {
        headline: 'Διαφορετικό ποσό.',
        explanation:
          billAmount && receiptAmount
            ? `Ο λογαριασμός ζητά ${billAmount}, ενώ η απόδειξη δείχνει ${receiptAmount}.`
            : 'Το ποσό του λογαριασμού διαφέρει από το ποσό της απόδειξης.',
      };
    },
    'field.currency_mismatch': (finding) => {
      const { billCurrency, billDisplay, receiptCurrency, receiptDisplay } =
        extractCurrencyMismatchTokens(finding);
      let explanation = 'Ο λογαριασμός και η απόδειξη έχουν διαφορετικό νόμισμα.';
      if (billCurrency && billDisplay && receiptCurrency && receiptDisplay) {
        explanation = `Ο λογαριασμός είναι σε ${billCurrency} (${billDisplay}), ενώ η απόδειξη είναι σε ${receiptCurrency} (${receiptDisplay}).`;
      } else if (billDisplay && receiptDisplay) {
        explanation = `Ο λογαριασμός δείχνει ${billDisplay}, ενώ η απόδειξη δείχνει ${receiptDisplay} σε άλλο νόμισμα.`;
      }
      return {
        headline: 'Διαφορετικό νόμισμα.',
        explanation,
      };
    },
    'field.amount_insufficient': () => ({
      headline: 'Το ποσό ή το νόμισμα δεν είναι σαφές.',
      explanation:
        'Και τα δύο έγγραφα χρειάζονται καθαρά τυπωμένο ποσό με ρητό νόμισμα για να συγκριθούν.',
    }),
    'field.party_match': (finding) => {
      const { billParty, receiptParty } = extractPartyMatchTokens(finding);
      return {
        headline: 'Ο εκδότης και ο παραλήπτης ταιριάζουν.',
        explanation:
          billParty && receiptParty
            ? `Ο εκδότης του λογαριασμού (${billParty}) ταιριάζει με τον παραλήπτη της απόδειξης (${receiptParty}).`
            : 'Ο εκδότης του λογαριασμού ταιριάζει με τον παραλήπτη της απόδειξης.',
      };
    },
    'field.party_mismatch': (finding) => {
      const { billParty, receiptParty } = extractPartyMismatchTokens(finding);
      return {
        headline: 'Διαφορετικός παραλήπτης.',
        explanation:
          billParty && receiptParty
            ? `Ο λογαριασμός αναφέρει εκδότη "${billParty}", ενώ η απόδειξη αναφέρει παραλήπτη "${receiptParty}".`
            : 'Ο εκδότης του λογαριασμού δεν ταιριάζει με τον παραλήπτη της απόδειξης.',
      };
    },
    'field.party_insufficient': () => ({
      headline: 'Ο εκδότης ή ο παραλήπτης δεν είναι σαφής.',
      explanation:
        'Τόσο το όνομα του εκδότη όσο και το όνομα του παραλήπτη πρέπει να διαβάζονται καθαρά.',
    }),
    'field.status_completed': (finding) => {
      const rawStatus = extractQuotedToken(finding.reason);
      return {
        headline: 'Η απόδειξη δείχνει ολοκληρωμένη μεταφορά.',
        explanation: rawStatus
          ? `Η απόδειξη αναγράφει κατάσταση πληρωμής "${rawStatus}".`
          : 'Η απόδειξη αναγράφει ρητά ότι η μεταφορά ολοκληρώθηκε.',
      };
    },
    'field.status_not_completed': (finding) => {
      const state = detectNonCompletedState(finding);
      const rawStatus = extractQuotedToken(finding.reason);
      const stateLabel = formatNonCompletedLabel(state, 'el');
      return {
        headline: 'Μεταφορά σε εκκρεμότητα ή αντιλογισμένη.',
        explanation: rawStatus
          ? `Η κατάσταση της απόδειξης είναι "${rawStatus}" (${stateLabel}). Το Owly υποστηρίζει αντιστοίχιση μόνο όταν η μεταφορά αναγράφεται ρητά ως ολοκληρωμένη.`
          : `Η μεταφορά εμφανίζεται ως ${stateLabel}, όχι ολοκληρωμένη. Το Owly υποστηρίζει αντιστοίχιση μόνο όταν η μεταφορά είναι ρητά ολοκληρωμένη.`,
      };
    },
    'field.status_insufficient': () => ({
      headline: 'Η κατάσταση πληρωμής της απόδειξης δεν είναι σαφής.',
      explanation:
        'Η απόδειξη δεν δείχνει καθαρά αν η μεταφορά ολοκληρώθηκε. Ανεβάστε απόδειξη που δείχνει ολοκληρωμένη πληρωμή.',
    }),
    'field.chronology_ok': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      return {
        headline: 'Η απόδειξη προηγείται του λογαριασμού.',
        explanation:
          receiptIso && billIso
            ? `Η απόδειξη έχει ημερομηνία ${receiptIso}, η οποία είναι προγενέστερη της ημερομηνίας έκδοσης του λογαριασμού (${billIso}).`
            : 'Η ημερομηνία ολοκλήρωσης της απόδειξης είναι προγενέστερη της ημερομηνίας έκδοσης του λογαριασμού.',
      };
    },
    'field.chronology_same_or_later': (finding) => {
      const [receiptIso, billIso] = extractIsoDates(finding.reason);
      const isSameDay =
        (receiptIso !== undefined && billIso !== undefined && receiptIso === billIso) ||
        /same day/i.test(`${finding.headline} ${finding.reason}`);
      let explanation: string;
      if (receiptIso && billIso) {
        explanation = isSameDay
          ? `Η ημερομηνία της απόδειξης (${receiptIso}) είναι την ίδια ημέρα με την έκδοση της ειδοποίησης (${billIso}), επομένως δεν αποδεικνύει προηγούμενη πληρωμή πριν την ειδοποίηση. Δεν διατίθεται προσχέδιο απάντησης.`
          : `Η ημερομηνία της απόδειξης (${receiptIso}) είναι μεταγενέστερη της έκδοσης της ειδοποίησης (${billIso}), επομένως δεν αποδεικνύει προηγούμενη πληρωμή πριν την ειδοποίηση. Δεν διατίθεται προσχέδιο απάντησης.`;
      } else {
        explanation =
          'Η ημερομηνία της απόδειξης δεν είναι προγενέστερη της ημερομηνίας έκδοσης της ειδοποίησης, επομένως δεν διατίθεται προσχέδιο απάντησης.';
      }
      return {
        headline: 'Η απόδειξη δεν είναι προγενέστερη της ειδοποίησης.',
        explanation,
      };
    },
    'field.chronology_insufficient': () => ({
      headline: 'Οι ημερομηνίες λείπουν ή είναι ασαφείς.',
      explanation:
        'Χρειάζονται καθαρές, μη αμφίβολες ημερομηνίες και στον λογαριασμό και στην απόδειξη για να ελεγχθεί η σειρά τους.',
    }),
  },
  buildChecklist: ({ reference, amount, billDate, receiptDate }) => {
    const billDetails = [billDate, amount, reference].filter((v): v is string => v !== null);
    const receiptDetails = [receiptDate, amount, reference].filter((v): v is string => v !== null);
    return [
      {
        id: 'attach_bill_notice',
        label: 'Αντίγραφο του λογαριασμού ή της ειδοποίησης πληρωμής',
        note:
          billDetails.length > 0
            ? `Επισυνάψτε το ξεχωριστά με εμφανή τα ${billDetails.join(', ')}. Το Owly δεν επισυνάπτει ούτε στέλνει αρχεία αυτόματα.`
            : 'Επισυνάψτε οι ίδιοι ένα καθαρό αντίγραφο του λογαριασμού ή της ειδοποίησης. Το Owly δεν επισυνάπτει ούτε στέλνει αρχεία αυτόματα.',
      },
      {
        id: 'attach_payment_receipt',
        label: 'Αντίγραφο της ολοκληρωμένης απόδειξης πληρωμής',
        note:
          receiptDetails.length > 0
            ? `Επισυνάψτε τη ξεχωριστά με εμφανή τα ${receiptDetails.join(', ')}. Κρύψτε αριθμούς τραπεζικών λογαριασμών ή καρτών που δεν χρειάζεται να μοιραστείτε.`
            : 'Επισυνάψτε οι ίδιοι ένα καθαρό αντίγραφο της ολοκληρωμένης απόδειξης. Κρύψτε αριθμούς λογαριασμών ή καρτών που δεν χρειάζεται να μοιραστείτε.',
      },
      {
        id: 'verify_official_contact',
        label: 'Αποστολή μόνο σε επίσημο στοιχείο επικοινωνίας που βρίσκετε μόνοι σας',
        note: 'Χρησιμοποιήστε τον επίσημο ιστότοπο, την πύλη ή την κάρτα μέλους του εκδότη, όχι ανεπιβεβαίωτα στοιχεία πάνω στην ειδοποίηση.',
      },
    ];
  },
};

const LANGUAGE_PACKS: Readonly<Record<CaseCopyLanguage, LanguageCopyPack>> = {
  en: EN_PACK,
  es: ES_PACK,
  el: EL_PACK,
};

/* ------------------------------------------------------------------------- */
/* Main deterministic verdict formatter                                      */
/* ------------------------------------------------------------------------- */

function extractMatchedSummaryTokens(findings: readonly CaseFinding[]): MatchedSummaryTokens {
  const refMatch = findings.find((f) => f.ruleId === 'field.reference_match');
  const amountMatch = findings.find((f) => f.ruleId === 'field.amount_match');
  const chronologyOk = findings.find((f) => f.ruleId === 'field.chronology_ok');

  const reference = refMatch ? extractReferenceMatchToken(refMatch) : null;
  const amount = amountMatch ? extractAmountMatchTokens(amountMatch).amount : null;
  const dates = chronologyOk ? extractIsoDates(chronologyOk.reason) : [];

  return {
    reference,
    amount,
    receiptDate: dates[0] ?? null,
    billDate: dates[1] ?? null,
  };
}

function selectVerdictHeadlineAndAction(
  comparison: CaseComparisonResult,
  localizedFindings: readonly CaseLocalizedFindingCopy[],
  pack: LanguageCopyPack,
): { headline: string; nextAction: string } {
  const rawFindings = comparison.findings;
  const hasRule = (ruleId: CaseFindingRuleId) => rawFindings.some((f) => f.ruleId === ruleId);

  switch (comparison.verdict) {
    case 'needs_documents': {
      const missingFinding = rawFindings.find((f) => f.ruleId === 'documents.missing');
      const localizedMissing = localizedFindings.find((f) => f.ruleId === 'documents.missing');
      const scope = detectMissingDocsScope(missingFinding);
      return {
        headline: localizedMissing?.headline ?? pack.verdictFallbackHeadline.needs_documents,
        nextAction: pack.missingDocsNextAction[scope],
      };
    }

    case 'blocked': {
      const firstBlocked = localizedFindings.find((f) => f.outcome === 'blocked');
      let nextAction = pack.verdictFallbackNextAction.blocked;
      if (firstBlocked) {
        switch (firstBlocked.ruleId) {
          case 'document.pending':
          case 'document.hostile':
          case 'document.wrong_role':
          case 'document.duplicate_bytes':
          case 'document.internal_contradiction':
          case 'document.failed':
            nextAction = pack.blockedNextAction[firstBlocked.ruleId];
            break;
          default:
            nextAction = pack.verdictFallbackNextAction.blocked;
        }
      }
      return {
        headline: firstBlocked?.headline ?? pack.verdictFallbackHeadline.blocked,
        nextAction,
      };
    }

    case 'conflict': {
      const wrongFieldFinding = localizedFindings.find((f) => f.isWrongFieldCollision);
      let headline: string;
      if (wrongFieldFinding) {
        headline = pack.wrongFieldCollisionHeadline;
      } else if (hasRule('field.amount_match') && hasRule('field.reference_mismatch')) {
        headline = pack.sameAmountDifferentRefHeadline;
      } else {
        const firstConflict = localizedFindings.find((f) => f.outcome === 'conflict');
        headline = firstConflict?.headline ?? pack.verdictFallbackHeadline.conflict;
      }
      return {
        headline,
        nextAction: pack.verdictFallbackNextAction.conflict,
      };
    }

    case 'insufficient': {
      const isLowLight = /better light/i.test(comparison.headline);
      const refGap = localizedFindings.find((f) => f.ruleId === 'field.reference_insufficient');
      const firstInsufficient = localizedFindings.find((f) => f.outcome === 'insufficient');
      const headline = isLowLight
        ? pack.lowLightHeadline(detectDocumentScope(comparison.headline))
        : (refGap ?? firstInsufficient)?.headline ?? pack.verdictFallbackHeadline.insufficient;

      let nextAction = pack.verdictFallbackNextAction.insufficient;
      if (hasRule('field.reference_insufficient')) {
        nextAction = pack.insufficientNextAction['field.reference_insufficient'];
      } else if (hasRule('field.status_not_completed')) {
        nextAction = pack.insufficientNextAction['field.status_not_completed'];
      } else if (hasRule('field.status_insufficient')) {
        nextAction = pack.insufficientNextAction['field.status_insufficient'];
      } else if (hasRule('field.amount_insufficient')) {
        nextAction = pack.insufficientNextAction['field.amount_insufficient'];
      } else if (hasRule('field.party_insufficient')) {
        nextAction = pack.insufficientNextAction['field.party_insufficient'];
      } else if (hasRule('field.chronology_insufficient')) {
        nextAction = pack.insufficientNextAction['field.chronology_insufficient'];
      }

      return { headline, nextAction };
    }

    case 'chronology_blocked': {
      const chronoFinding = localizedFindings.find((f) => f.outcome === 'chronology_blocked');
      return {
        headline: chronoFinding?.headline ?? pack.verdictFallbackHeadline.chronology_blocked,
        nextAction: pack.verdictFallbackNextAction.chronology_blocked,
      };
    }

    case 'match_ready':
      return {
        headline: pack.verdictFallbackHeadline.match_ready,
        nextAction: pack.verdictFallbackNextAction.match_ready,
      };
  }
}

export const formatCaseVerdictCopy: FormatCaseVerdictCopyFn = (
  comparison: CaseComparisonResult,
  language: CaseCopyLanguage,
): CaseLocalizedVerdictCopy => {
  const pack = LANGUAGE_PACKS[language];

  const localizedFindings: CaseLocalizedFindingCopy[] = comparison.findings.map((finding) => {
    const formatted = pack.findings[finding.ruleId](finding);
    return {
      ruleId: finding.ruleId,
      outcome: finding.outcome,
      field: finding.field,
      headline: formatted.headline,
      explanation: formatted.explanation,
      isWrongFieldCollision: isWrongFieldReferenceCollision(finding),
    };
  });

  const { headline, nextAction } = selectVerdictHeadlineAndAction(
    comparison,
    localizedFindings,
    pack,
  );

  const summaryTokens = extractMatchedSummaryTokens(comparison.findings);

  return {
    language,
    locale: CASE_COPY_LOCALES[language],
    verdict: comparison.verdict,
    statusPill: formatCandidateStatusPill(comparison.verdict, language),
    headline,
    nextAction,
    findings: localizedFindings,
    checklistTitle: CHECKLIST_TITLE_COPY[language],
    checklist: pack.buildChecklist(summaryTokens),
    revocationAnnouncement: formatRevocationAnnouncement(language),
    bottomLine: BOTTOM_LINE_COPY[language],
    draftLanguageNote: DRAFT_LANGUAGE_NOTE_COPY[language],
  };
};
