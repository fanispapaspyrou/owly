/**
 * Small, dated snapshot of real public helplines, plus the labeled fictional
 * demo issuer. Each real entry names the official page it was copied from
 * and the date it was checked. These numbers are compared, never dialed.
 *
 * A match never authenticates a letter. A mismatch only says the printed
 * number is not the one the organization publishes.
 */
import { JUDGE_DEMO_ISSUER_KEY } from './judge-directory.ts';

export interface DirectoryEntry {
  key: string;
  issuer: string;
  /** Names that identify this issuer when printed on a letter. Case-insensitive, whole words. */
  names: string[];
  /** ISO 3166 country the issuer operates in. Used for IBAN country checks. */
  country: 'US' | 'GB' | 'GR';
  /** Official numbers as published. */
  phones: { display: string; e164: string; label: string }[];
  source_url: string | null;
  verified_as_of: string | null;
  fictional: boolean;
}

export const PUBLIC_DIRECTORY: DirectoryEntry[] = [
  {
    key: 'us-medicare',
    issuer: 'Medicare (CMS)',
    names: ['Medicare', 'Centers for Medicare & Medicaid Services', 'Centers for Medicare and Medicaid Services'],
    country: 'US',
    phones: [
      { display: '1-800-633-4227', e164: '+18006334227', label: '1-800-MEDICARE' },
      { display: '1-877-486-2048', e164: '+18774862048', label: 'TTY' },
    ],
    source_url: 'https://www.medicare.gov/talk-to-someone',
    verified_as_of: '2026-12-16',
    fictional: false,
  },
  {
    key: 'us-irs',
    issuer: 'Internal Revenue Service (IRS)',
    names: ['Internal Revenue Service', 'IRS'],
    country: 'US',
    phones: [{ display: '800-829-1040', e164: '+18008291040', label: 'Individuals' }],
    source_url: 'https://www.irs.gov/help/telephone-assistance',
    verified_as_of: '2026-12-16',
    fictional: false,
  },
  {
    key: 'uk-nhs',
    issuer: 'NHS 111',
    names: ['NHS'],
    country: 'GB',
    phones: [{ display: '111', e164: '111', label: 'NHS 111' }],
    source_url: 'https://www.nhs.uk/nhs-services/urgent-and-emergency-care-services/when-to-use-111/',
    verified_as_of: '2026-12-16',
    fictional: false,
  },
  {
    key: 'gr-aade',
    issuer: 'ΑΑΔΕ (Independent Authority for Public Revenue)',
    names: ['ΑΑΔΕ', 'Α.Α.Δ.Ε.', 'AADE', 'Ανεξάρτητη Αρχή Δημοσίων Εσόδων', 'Independent Authority for Public Revenue'],
    country: 'GR',
    phones: [{ display: '1521', e164: '1521', label: 'my1521 taxpayer service' }],
    source_url: 'https://www.aade.gr/epikoinonia',
    verified_as_of: '2026-12-16',
    fictional: false,
  },
  {
    key: 'gr-efka',
    issuer: 'e-ΕΦΚΑ (Unified Social Security Fund)',
    names: ['e-ΕΦΚΑ', 'ΕΦΚΑ', 'e-EFKA', 'EFKA', 'Ηλεκτρονικός Εθνικός Φορέας Κοινωνικής Ασφάλισης'],
    country: 'GR',
    phones: [{ display: '1555', e164: '1555', label: 'Citizen service line' }],
    source_url: 'https://www.e-efka.gov.gr/epikoinonia',
    verified_as_of: '2026-12-16',
    fictional: false,
  },
  {
    key: JUDGE_DEMO_ISSUER_KEY,
    issuer: 'Maple Harbor Health Plan (fictional demo issuer)',
    names: ['Maple Harbor Health Plan'],
    country: 'US',
    phones: [{ display: '(202) 555-0142', e164: '+12025550142', label: 'Fictional demo reference' }],
    source_url: null,
    verified_as_of: null,
    fictional: true,
  },
];

export function getDirectoryEntry(key: string | undefined): DirectoryEntry | null {
  return key === undefined ? null : PUBLIC_DIRECTORY.find((e) => e.key === key) ?? null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface IssuerMatch {
  entry: DirectoryEntry;
  start: number;
  end: number;
}

/**
 * The issuer the letter claims to be: the earliest directory name printed in
 * the letterhead (the first two non-empty lines). A name mentioned in the
 * body ("your Medicare Advantage plan") is not a claim to be that agency.
 * The claim is untrusted; it only chooses what the printed contact is
 * compared against.
 */
export const LETTERHEAD_LINES = 2;

export function findClaimedIssuer(text: string): IssuerMatch | null {
  const head = [...text.matchAll(/[^\r\n]*\S[^\r\n]*/g)].slice(0, LETTERHEAD_LINES).at(-1);
  const limit = head ? head.index + head[0].length : 0;
  let best: IssuerMatch | null = null;
  for (const entry of PUBLIC_DIRECTORY) {
    for (const name of entry.names) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'iu');
      const m = re.exec(text);
      if (m && m.index + m[0].length <= limit && (best === null || m.index < best.start)) {
        best = { entry, start: m.index, end: m.index + m[0].length };
      }
    }
  }
  return best;
}
