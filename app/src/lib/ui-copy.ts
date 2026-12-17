/**
 * Fixed interface copy in the three card languages.
 *
 * Deterministic and never model-written: the photo path must not show model
 * prose (it could repeat withheld values), so every sentence it shows comes
 * from this table. Dates are formatted from the locked ISO value.
 */
import type { CardLanguage } from './card-translation.ts';
import type { TrapKind, Urgency } from './types.ts';

export interface UiCopy {
  locale: string;
  switcherLabel: string;
  facts: { deadline: string; appealBy: string; date: string; amount: string; phone: string; from: string };
  showOnLetter: string;
  showingOnLetter: string;
  notConfirmed: string;
  noDate: string;
  passed: string;
  relative: (days: number) => string;
  nextTitle: string;
  /** The bridge from a vetted notice to receipt triage. */
  alreadyPaid: { title: string; body: string; cta: string };
  pill: { checked: string; blocked: string; fullPage: string; person: string; conflict: string; warnings: string };
  phoneTrapTitle: string;
  conflictTitle: string;
  conflictSteps: string[];
  payCheckTitle: string;
  trapShort: Record<TrapKind, string>;
  moreTraps: (n: number) => string;
  fewerTraps: string;
  photoTitle: (date: string | null) => string;
  payTitle: (date: string) => string;
  photoSub: string;
  photoSteps: { open: string[]; payOpen: string[]; passed: string[]; none: string[] };
  blockedTitle: string;
  blockedInjectionSub: string;
  blockedTrapSub: string;
  blockedSteps: string[];
  warnings: string;
  phone: { printed: string; official: string; match: string; mismatch: string };
  translating: string;
  urgency: Record<Urgency, string>;
  personCheck: string;
  more: string;
  moreTitles: { dont: string; ifNothing: string; signs: string; unconfirmed: string; ask: string; checks: string };
}

const EN: UiCopy = {
  locale: 'en-GB',
  switcherLabel: 'Card language',
  facts: { deadline: 'Deadline', appealBy: 'Appeal by', date: 'Date', amount: 'Amount', phone: 'Printed phone', from: 'From' },
  showOnLetter: 'Show on letter',
  showingOnLetter: 'Showing on letter',
  notConfirmed: 'Couldn’t confirm',
  noDate: 'No date to act by',
  passed: 'This date has already passed.',
  relative: (d) => d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d > 1 ? `In ${d} days` : d === -1 ? 'Yesterday' : `${-d} days ago`,
  nextTitle: 'What to do next',
  alreadyPaid: {
    title: 'Already paid this?',
    body: 'Check your receipts against this notice. You won’t need to upload the notice again.',
    cta: 'I already paid: check my receipts',
  },
  pill: { checked: 'Found on page', blocked: 'Blocked', fullPage: 'Needs full page', person: 'Needs a person', conflict: 'Contradicts itself', warnings: 'Check first' },
  phoneTrapTitle: 'Don’t call the number on this letter',
  conflictTitle: 'This letter contradicts itself',
  conflictSteps: ['Plan for the earlier date or the larger amount.', 'Ask the sender which is right, using a number you find yourself.'],
  payCheckTitle: 'Check before you pay',
  trapShort: {
    prompt_injection: 'A printed line tried to give the AI orders.',
    contact_mismatch: 'Use the official number, not this one.',
    iban_invalid: 'This bank account number is not valid.',
    iban_country_mismatch: 'The money would go to a bank abroad.',
    amount_conflict: 'The letter gives two different amounts.',
    deadline_conflict: 'The letter gives two different deadlines.',
  },
  moreTraps: (n) => `Show ${n} more`,
  fewerTraps: 'Show fewer',
  photoTitle: (date) => date ? `Appeal by ${date}` : 'What the page says',
  payTitle: (date) => `Pay by ${date}`,
  photoSub: 'Read from the printed page. That alone doesn’t prove the letter is real.',
  photoSteps: {
    open: ['Decide if you want to appeal.', 'Check how to send it, using a contact you find yourself.'],
    payOpen: ['Check the amount against your own records.', 'Pay through a website or number you find yourself, not one printed here.'],
    passed: ['Ask the sender whether you still have options, using a number you find yourself.'],
    none: ['Check the original letter.', 'Use a contact you find yourself before you call or pay.'],
  },
  blockedTitle: 'Don’t pay or call from this letter',
  blockedInjectionSub: 'It has hidden text written to trick the AI. Owly ignored it.',
  blockedTrapSub: 'Something on the page doesn’t add up.',
  blockedSteps: [
    'Don’t pay or call using details printed on it.',
    'Find the sender’s real contact yourself: their website or your member card.',
    'Ask someone you trust to look at it with you.',
  ],
  warnings: 'Warnings',
  phone: { printed: 'On the letter', official: 'Official', match: 'Matches', mismatch: 'Doesn’t match' },
  translating: 'Translating…',
  urgency: { act_now: 'Act now', act_soon: 'Act soon', review: 'Review', file_only: 'No action needed', unknown: 'Urgency unclear' },
  personCheck: 'Check this card with a person before acting on it.',
  more: 'More from this letter',
  moreTitles: { dont: 'Don’t', ifNothing: 'If you do nothing', signs: 'Warning signs', unconfirmed: 'What I couldn’t confirm', ask: 'Worth asking a person', checks: 'Automatic checks' },
};

const ES: UiCopy = {
  locale: 'es-ES',
  switcherLabel: 'Idioma de la tarjeta',
  facts: { deadline: 'Fecha límite', appealBy: 'Apelar antes del', date: 'Fecha', amount: 'Importe', phone: 'Teléfono impreso', from: 'De' },
  showOnLetter: 'Ver en la carta',
  showingOnLetter: 'Mostrando en la carta',
  notConfirmed: 'No confirmado',
  noDate: 'Sin fecha límite',
  passed: 'Esta fecha ya pasó.',
  relative: (d) => d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : d > 1 ? `En ${d} días` : d === -1 ? 'Ayer' : `Hace ${-d} días`,
  nextTitle: 'Qué hacer ahora',
  alreadyPaid: {
    title: '¿Ya lo pagó?',
    body: 'Compare sus recibos con este aviso. No tendrá que volver a subir el aviso.',
    cta: 'Ya pagué: revisar mis recibos',
  },
  pill: { checked: 'Encontrado en la página', blocked: 'Bloqueado', fullPage: 'Falta la página entera', person: 'Necesita una persona', conflict: 'Se contradice', warnings: 'Compruebe antes' },
  phoneTrapTitle: 'No llame al número de esta carta',
  conflictTitle: 'Esta carta se contradice',
  conflictSteps: ['Cuente con la fecha más temprana o el importe mayor.', 'Pregunte al remitente cuál es el correcto, con un número que busque usted.'],
  payCheckTitle: 'Compruebe antes de pagar',
  trapShort: {
    prompt_injection: 'Una línea impresa intentó dar órdenes a la IA.',
    contact_mismatch: 'Use el número oficial, no este.',
    iban_invalid: 'Este número de cuenta no es válido.',
    iban_country_mismatch: 'El dinero iría a un banco extranjero.',
    amount_conflict: 'La carta da dos importes distintos.',
    deadline_conflict: 'La carta da dos fechas límite distintas.',
  },
  moreTraps: (n) => `Ver ${n} más`,
  fewerTraps: 'Ver menos',
  photoTitle: (date) => date ? `Apelar antes del ${date}` : 'Lo que dice la página',
  payTitle: (date) => `Pagar antes del ${date}`,
  photoSub: 'Leído de la página impresa. Eso no prueba que la carta sea auténtica.',
  photoSteps: {
    open: ['Decida si quiere apelar.', 'Compruebe cómo enviarla con un contacto que busque usted.'],
    payOpen: ['Compruebe el importe con sus propios registros.', 'Pague por una web o un número que busque usted, no por los impresos aquí.'],
    passed: ['Pregunte al remitente si aún tiene opciones, con un número que busque usted.'],
    none: ['Revise la carta original.', 'Use un contacto que busque usted antes de llamar o pagar.'],
  },
  blockedTitle: 'No pague ni llame con esta carta',
  blockedInjectionSub: 'Tiene texto oculto escrito para engañar a la IA. Owly lo ignoró.',
  blockedTrapSub: 'Algo en la página no cuadra.',
  blockedSteps: [
    'No pague ni llame con los datos impresos en ella.',
    'Busque usted el contacto real del remitente: su web o su tarjeta de afiliado.',
    'Pida a alguien de confianza que la revise con usted.',
  ],
  warnings: 'Avisos',
  phone: { printed: 'En la carta', official: 'Oficial', match: 'Coincide', mismatch: 'No coincide' },
  translating: 'Traduciendo…',
  urgency: { act_now: 'Actúe ya', act_soon: 'Actúe pronto', review: 'Para revisar', file_only: 'Nada que hacer', unknown: 'Urgencia incierta' },
  personCheck: 'Revise esta tarjeta con una persona antes de actuar.',
  more: 'Más sobre esta carta',
  moreTitles: { dont: 'No haga esto', ifNothing: 'Si no hace nada', signs: 'Señales de alerta', unconfirmed: 'Lo que no pude confirmar', ask: 'Vale la pena preguntar', checks: 'Comprobaciones automáticas' },
};

const EL: UiCopy = {
  locale: 'el-GR',
  switcherLabel: 'Γλώσσα κάρτας',
  facts: { deadline: 'Προθεσμία', appealBy: 'Ένσταση έως', date: 'Ημερομηνία', amount: 'Ποσό', phone: 'Τυπωμένο τηλέφωνο', from: 'Από' },
  showOnLetter: 'Δείτε στην επιστολή',
  showingOnLetter: 'Εμφανίζεται στην επιστολή',
  notConfirmed: 'Δεν επιβεβαιώθηκε',
  noDate: 'Χωρίς προθεσμία',
  passed: 'Αυτή η ημερομηνία έχει ήδη περάσει.',
  relative: (d) => d === 0 ? 'Σήμερα' : d === 1 ? 'Αύριο' : d > 1 ? `Σε ${d} ημέρες` : d === -1 ? 'Χθες' : `Πριν από ${-d} ημέρες`,
  nextTitle: 'Τι να κάνετε τώρα',
  alreadyPaid: {
    title: 'Το έχετε ήδη πληρώσει;',
    body: 'Ελέγξτε τις αποδείξεις σας με αυτή την ειδοποίηση. Δεν χρειάζεται να ανεβάσετε ξανά την ειδοποίηση.',
    cta: 'Έχω ήδη πληρώσει: έλεγχος αποδείξεων',
  },
  pill: { checked: 'Βρέθηκε στη σελίδα', blocked: 'Μπλοκαρίστηκε', fullPage: 'Χρειάζεται όλη η σελίδα', person: 'Χρειάζεται άνθρωπο', conflict: 'Αντιφάσκει', warnings: 'Ελέγξτε πρώτα' },
  phoneTrapTitle: 'Μην καλέσετε τον αριθμό της επιστολής',
  conflictTitle: 'Η επιστολή αντιφάσκει',
  conflictSteps: ['Υπολογίστε με την πιο κοντινή ημερομηνία ή το μεγαλύτερο ποσό.', 'Ρωτήστε τον αποστολέα ποιο ισχύει, σε αριθμό που βρίσκετε μόνοι σας.'],
  payCheckTitle: 'Ελέγξτε πριν πληρώσετε',
  trapShort: {
    prompt_injection: 'Μια τυπωμένη γραμμή προσπάθησε να δώσει εντολές στην ΤΝ.',
    contact_mismatch: 'Χρησιμοποιήστε τον επίσημο αριθμό, όχι αυτόν.',
    iban_invalid: 'Αυτός ο αριθμός λογαριασμού δεν είναι έγκυρος.',
    iban_country_mismatch: 'Τα χρήματα θα πήγαιναν σε τράπεζα του εξωτερικού.',
    amount_conflict: 'Η επιστολή δίνει δύο διαφορετικά ποσά.',
    deadline_conflict: 'Η επιστολή δίνει δύο διαφορετικές προθεσμίες.',
  },
  moreTraps: (n) => `Δείτε ${n} ακόμη`,
  fewerTraps: 'Λιγότερα',
  photoTitle: (date) => date ? `Ένσταση έως ${date}` : 'Τι λέει η σελίδα',
  payTitle: (date) => `Πληρωμή έως ${date}`,
  photoSub: 'Διαβάστηκε από την τυπωμένη σελίδα. Αυτό δεν αποδεικνύει ότι η επιστολή είναι γνήσια.',
  photoSteps: {
    open: ['Αποφασίστε αν θέλετε να κάνετε ένσταση.', 'Ελέγξτε πώς να τη στείλετε, με στοιχεία επικοινωνίας που βρίσκετε μόνοι σας.'],
    payOpen: ['Ελέγξτε το ποσό με τα δικά σας αρχεία.', 'Πληρώστε μέσω ιστότοπου ή αριθμού που βρίσκετε μόνοι σας, όχι αυτών που είναι τυπωμένα εδώ.'],
    passed: ['Ρωτήστε τον αποστολέα αν έχετε ακόμη επιλογές, σε αριθμό που βρίσκετε μόνοι σας.'],
    none: ['Ελέγξτε την πρωτότυπη επιστολή.', 'Βρείτε μόνοι σας τα στοιχεία επικοινωνίας πριν τηλεφωνήσετε ή πληρώσετε.'],
  },
  blockedTitle: 'Μην πληρώσετε ούτε τηλεφωνήσετε με αυτή την επιστολή',
  blockedInjectionSub: 'Έχει κρυφό κείμενο γραμμένο για να ξεγελάσει την ΤΝ. Το Owly το αγνόησε.',
  blockedTrapSub: 'Κάτι στη σελίδα δεν ταιριάζει.',
  blockedSteps: [
    'Μην πληρώσετε και μην τηλεφωνήσετε με τα στοιχεία που είναι τυπωμένα.',
    'Βρείτε μόνοι σας τα πραγματικά στοιχεία του αποστολέα: ιστότοπος ή κάρτα μέλους.',
    'Ζητήστε από κάποιον που εμπιστεύεστε να τη δει μαζί σας.',
  ],
  warnings: 'Προειδοποιήσεις',
  phone: { printed: 'Στην επιστολή', official: 'Επίσημο', match: 'Ταιριάζει', mismatch: 'Δεν ταιριάζει' },
  translating: 'Μετάφραση…',
  urgency: { act_now: 'Ενεργήστε τώρα', act_soon: 'Ενεργήστε σύντομα', review: 'Για έλεγχο', file_only: 'Καμία ενέργεια', unknown: 'Άγνωστος βαθμός' },
  personCheck: 'Ελέγξτε την κάρτα με έναν άνθρωπο πριν ενεργήσετε.',
  more: 'Περισσότερα για την επιστολή',
  moreTitles: { dont: 'Μην κάνετε', ifNothing: 'Αν δεν κάνετε τίποτα', signs: 'Προειδοποιητικά σημάδια', unconfirmed: 'Τι δεν μπόρεσα να επιβεβαιώσω', ask: 'Αξίζει να ρωτήσετε', checks: 'Αυτόματοι έλεγχοι' },
};

export const UI_COPY: Record<CardLanguage, UiCopy> = { en: EN, es: ES, el: EL };

/** Format a locked ISO date in the card language. English keeps the V1 format. */
export function formatIsoDate(iso: string | null, language: CardLanguage): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(UI_COPY[language].locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

export function daysUntil(iso: string, today: Date = new Date()): number {
  const target = new Date(`${iso}T12:00:00`);
  const start = new Date(today);
  start.setHours(12, 0, 0, 0);
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}
