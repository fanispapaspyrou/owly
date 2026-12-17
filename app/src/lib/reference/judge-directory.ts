/** Fictional US demo data. Select the key outside the letter-reading flow. */
export const JUDGE_DEMO_ISSUER_KEY = 'maple-harbor-demo';

export interface DemoReferenceContact {
  issuer: string;
  display: string;
}

const directory = new Map<string, DemoReferenceContact>([
  [JUDGE_DEMO_ISSUER_KEY, { issuer: 'Maple Harbor Health Plan', display: '(202) 555-0142' }],
]);

export function getDemoReference(issuerKey: string | undefined): DemoReferenceContact | null {
  return issuerKey === undefined ? null : directory.get(issuerKey) ?? null;
}
