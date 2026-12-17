/**
 * Dev-only automated accessibility audit (issue #26).
 *
 * Open the dev server with `?axe` (e.g. http://localhost:5188/?axe). axe-core
 * runs against the current screen and exposes `window.plainpaperAxe()` so a
 * tester (or a browser automation script) can re-run it on every view.
 * Never bundled into production builds: imported only behind
 * `import.meta.env.DEV`.
 */
import axe from 'axe-core';

export interface AxeSummary {
  url: string;
  view: string;
  violations: { id: string; impact: string | null; help: string; nodes: number; targets: string[] }[];
  passes: number;
  incomplete: number;
}

async function run(): Promise<AxeSummary> {
  const results = await axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
  });
  const summary: AxeSummary = {
    url: location.href,
    view: document.querySelector('h1')?.textContent?.trim() ?? '(no h1)',
    violations: results.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      help: v.help,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
    })),
    passes: results.passes.length,
    incomplete: results.incomplete.length,
  };
  console.info('[axe]', JSON.stringify(summary));
  return summary;
}

declare global {
  interface Window {
    plainpaperAxe?: () => Promise<AxeSummary>;
  }
}

window.plainpaperAxe = run;
