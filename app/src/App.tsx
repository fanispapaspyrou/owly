import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExtractStep } from './lib/extract';
import { extract, resolveExtraction } from './lib/extract';
import { APP_SAMPLES, NOTICE_FIXTURE_ID } from './lib/fixtures';
import type { ExtractionResult, IntakeInput } from './lib/types';
import { createNoticeHandoffPayload } from './lib/case/handoff';
import { CASE_FIXTURES } from '../../tests/case-fixtures.ts';
import { AppHeader, type JourneyProgress, type JourneyStep, type OwlStatus } from './components/AppHeader';
import { Intake } from './components/Intake';
import { Processing } from './components/Processing';
import { ResultView } from './components/ResultView';
import { CaseWorkspace } from './components/case/CaseWorkspace';
import { TriageWorkspace, type NoticeSource, type TriagePhase } from './components/triage/TriageWorkspace';
import { readPhoto, releasePhoto, type PhotoEvidence } from './lib/photo';
import { useDisplayPrefs } from './hooks/useDisplayPrefs';
import { DaylightSky } from './components/design/DaylightSky';
import { Landing } from './components/landing/Landing';

type ResultViewState = { name: 'result'; runId: number; result: ExtractionResult; photo?: PhotoEvidence; photoStartedAt?: number };

type TriageSession = { key: number; notice: NoticeSource | null; fromRunId: number | null };

type View =
  | { name: 'intake' }
  | { name: 'processing' }
  | ResultViewState
  | { name: 'triage'; notice: NoticeSource | null; from: ResultViewState | null }
  | { name: 'case' };

type Route = 'landing' | 'app';

const REPO_URL = 'https://github.com/dimos-vasalakis/PlainPaper-hackathon';

/** `/` with no query is the landing page; `/app` and every deep link (?sample, ?mode) is the app. */
function routeFromLocation(): Route {
  if (typeof window === 'undefined') return 'app';
  const path = window.location.pathname.replace(/\/+$/, '');
  return path === '' && !window.location.search ? 'landing' : 'app';
}

/** What the owl in the bar shows for each view. */
function owlFor(view: View, phase: TriagePhase): OwlStatus {
  switch (view.name) {
    case 'processing':
      return { state: 'working', mood: 'neutral', label: 'Reading the notice' };
    case 'triage':
      if (phase.approved) return { state: 'idle', mood: 'happy', label: 'Reply approved' };
      if (phase.replyReady) return { state: 'idle', mood: 'happy', label: 'One receipt matches' };
      return { state: 'idle', mood: 'neutral', label: 'Checking receipts' };
    case 'case':
      return { state: 'idle', mood: 'neutral', label: 'Comparing bill & receipt' };
    case 'result':
      if (view.result.kind === 'failure') return { state: 'blocked', mood: 'neutral', label: 'Could not read this one' };
      if (view.result.report && !view.result.report.accepted) return { state: 'waiting', mood: 'neutral', label: 'Needs your eyes' };
      return { state: 'idle', mood: 'happy', label: 'Notice checked' };
    default:
      return { state: 'idle', mood: 'neutral', label: 'Ready' };
  }
}

function initialViewFromLocation(): View {
  if (typeof window === 'undefined') return { name: 'intake' };
  const params = new URLSearchParams(window.location.search);
  const sampleId = params.get('sample');
  if (sampleId && APP_SAMPLES.some((f) => f.id === sampleId)) {
    return { name: 'intake' };
  }
  const mode = params.get('mode');
  if (mode === 'case') return { name: 'case' };
  if (mode === 'triage') {
    // The no-key demo path: the sample notice, ready for receipts.
    return { name: 'triage', notice: { kind: 'fixture', document: CASE_FIXTURES.sheetA }, from: null };
  }
  return { name: 'intake' };
}

/**
 * App shell. One journey: vet the notice → check receipts → review the reply.
 * Focus moves to the new view's heading on each transition so keyboard and
 * screen-reader users hear where they are. A run token invalidates in-flight
 * work on restart so a late response cannot repopulate the old result, image,
 * highlight, or timer.
 */
export function App() {
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const prefs = useDisplayPrefs();

  useEffect(() => {
    const onPop = () => setRoute(routeFromLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    document.title = route === 'landing' ? 'Owly · The owl reads the fine print before you pay' : 'Owly';
  }, [route]);

  const go = (next: Route) => {
    window.history.pushState(null, '', next === 'landing' ? '/' : '/app');
    setRoute(next);
    window.scrollTo({ top: 0 });
  };

  if (route === 'landing') {
    return (
      <>
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        <Landing onOpenApp={() => go('app')} />
      </>
    );
  }
  return <Workspace prefs={prefs} onLanding={() => go('landing')} />;
}

function Workspace({ prefs, onLanding }: { prefs: ReturnType<typeof useDisplayPrefs>; onLanding: () => void }) {
  const [view, setView] = useState<View>(initialViewFromLocation);
  // One receipt check per vetted notice. It stays mounted (hidden) while the
  // notice is on screen, so stepping back and forward keeps the receipts,
  // the selection and any approval, and never re-reads a photo.
  const triageKey = useRef(0);
  const [session, setSession] = useState<TriageSession | null>(() =>
    view.name === 'triage' ? { key: 0, notice: view.notice, fromRunId: view.from?.runId ?? null } : null,
  );
  const [step, setStep] = useState<ExtractStep['id']>('reading');
  const [phase, setPhase] = useState<TriagePhase>({ replyReady: false, approved: false });
  const previousView = useRef<View['name'] | null>(null);
  const runIdRef = useRef(0);
  const currentPhotoRef = useRef<PhotoEvidence | null>(null);
  /** The run that produced the current notice result, to decide whether it can hand off. */
  const lastInput = useRef<{ kind: 'fixture'; fixtureId: string } | { kind: 'photo'; file: File } | { kind: 'text' } | null>(null);

  const photoRequest = useRef<AbortController | null>(null);

  function clearPhoto() {
    photoRequest.current?.abort();
    photoRequest.current = null;
    releasePhoto(currentPhotoRef.current);
    currentPhotoRef.current = null;
  }

  useEffect(() => () => {
    runIdRef.current++;
    clearPhoto();
  }, []);

  useEffect(() => {
    // Keep the browser's natural tab order on first load: the skip link and
    // header controls must come before the intake heading. Only move focus
    // when the view actually changes.
    if (previousView.current === null || previousView.current === view.name) {
      previousView.current = view.name;
      return;
    }
    previousView.current = view.name;
    const id = requestAnimationFrame(() => {
      // A kept receipt check may sit hidden in the page; focus the visible view's heading.
      const headings = document.querySelectorAll<HTMLElement>('[data-view-heading]');
      [...headings].find((h) => !h.closest('[hidden]'))?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(id);
  }, [view.name]);

  function beginRun() {
    const runId = ++runIdRef.current;
    clearPhoto();
    setSession(null);
    setView({ name: 'processing' });
    setStep('reading');
    return { runId, onStep: (next: ExtractStep['id']) => {
      if (runIdRef.current === runId) setStep(next);
    } };
  }

  async function run(input: IntakeInput) {
    const { runId, onStep } = beginRun();
    lastInput.current = input.kind === 'fixture' ? { kind: 'fixture', fixtureId: input.fixtureId } : { kind: 'text' };
    const result = await extract(input, { onStep });
    if (runIdRef.current === runId) setView({ name: 'result', runId, result });
  }

  async function runPhoto(file: File) {
    const photoStartedAt = performance.now();
    const { runId, onStep } = beginRun();
    lastInput.current = { kind: 'photo', file };
    const controller = new AbortController();
    photoRequest.current = controller;
    const { result, photo } = await readPhoto(file, { onStep, signal: controller.signal });
    if (runIdRef.current !== runId) {
      releasePhoto(photo);
      return;
    }
    photoRequest.current = null;
    currentPhotoRef.current = photo ?? null;
    setView({ name: 'result', runId, result, photo, photoStartedAt });
  }

  // Deep links are text sample playback, never photo reads.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('sample');
    if (!id || !APP_SAMPLES.some((f) => f.id === id)) return;
    // &fast=1 skips the simulated latency; same validator path as the UI.
    const input = { kind: 'fixture', fixtureId: id } as const;
    if (params.get('fast') === '1') {
      lastInput.current = { kind: 'fixture', fixtureId: id };
      setView({ name: 'result', runId: 0, result: resolveExtraction(input) });
      return;
    }
    // StrictMode tears down the first effect before the queued read begins.
    const start = window.setTimeout(() => void run(input), 0);
    return () => window.clearTimeout(start);
    // Run once on load only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const home = () => {
    runIdRef.current++;
    clearPhoto();
    lastInput.current = null;
    setSession(null);
    if (window.location.pathname !== '/app' || window.location.search) window.history.replaceState(null, '', '/app');
    setView({ name: 'intake' });
    setStep('reading');
  };

  const openTriage = (notice: NoticeSource | null, from: ResultViewState | null) => {
    const fromRunId = from?.runId ?? null;
    if (session && from && session.fromRunId === fromRunId) {
      // Back to the same notice's receipts: keep everything as it was.
      setView({ name: 'triage', notice: session.notice, from });
      return;
    }
    setPhase({ replyReady: false, approved: false });
    setSession({ key: ++triageKey.current, notice, fromRunId });
    setView({ name: 'triage', notice, from });
  };

  /** Can this notice result hand off to receipt triage without a new upload? */
  function handoffFor(current: ResultViewState): NoticeSource | null {
    const input = lastInput.current;
    if (!input || current.result.kind !== 'card') return null;
    if (input.kind === 'fixture') {
      return input.fixtureId === NOTICE_FIXTURE_ID ? { kind: 'fixture', document: CASE_FIXTURES.sheetA } : null;
    }
    if (input.kind === 'photo' && __JUDGE_PHOTO_ENABLED__) {
      const handoff = createNoticeHandoffPayload(input.file, current.result);
      return handoff.ok ? { kind: 'photo', file: handoff.payload.file, label: handoff.payload.sourceLabel } : null;
    }
    return null;
  }

  const resultHandoff = view.name === 'result' ? handoffFor(view) : null;

  const onPhaseChange = useCallback((next: TriagePhase) => {
    setPhase((prev) => (prev.replyReady === next.replyReady && prev.approved === next.approved ? prev : next));
  }, []);

  const progress: JourneyProgress = useMemo(() => {
    const reachable = new Set<JourneyStep>();
    const done = new Set<JourneyStep>();
    let current: JourneyStep = 'vet';
    if (view.name === 'result') {
      if (resultHandoff) reachable.add('receipts');
    } else if (view.name === 'triage') {
      current = phase.replyReady ? 'reply' : 'receipts';
      if (view.from) {
        reachable.add('vet');
        done.add('vet');
      }
      reachable.add('receipts');
      if (phase.replyReady) {
        reachable.add('reply');
        done.add('receipts');
      }
      if (phase.approved) done.add('reply');
    } else if (view.name === 'case') {
      current = 'receipts';
    }
    return {
      current,
      reachable,
      done,
      onStep: (target) => {
        if (target === 'vet' && view.name === 'triage' && view.from) setView(view.from);
        else if (target === 'receipts' && view.name === 'result' && resultHandoff) openTriage(resultHandoff, view);
        else if (view.name === 'triage') {
          const id = target === 'reply' ? 'triage-reply' : 'triage-receipts';
          const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
          document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        }
      },
    };
    // resultHandoff derives from view and a ref; view covers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, phase]);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>

      <div className="ws" data-view={view.name}>
        <DaylightSky className="ws-ground" />
        <AppHeader prefs={prefs} owl={owlFor(view, phase)} progress={progress} onHome={home} onLanding={onLanding} />

        <div className="ws-main">
          <main id="main" data-view={view.name}>
            {view.name === 'intake' ? <Intake
              onText={(text) => void run({ kind: 'text', text })}
              onFixture={(fixtureId) => void run({ kind: 'fixture', fixtureId })}
              onPhoto={__JUDGE_PHOTO_ENABLED__ ? (file) => void runPhoto(file) : undefined}
              onCompareCase={() => openTriage(null, null)}
            /> : null}

            {view.name === 'processing' ? <Processing step={step} /> : null}

            {view.name === 'result' ? (
              <ResultView
                key={view.runId}
                result={view.result}
                photo={view.photo}
                photoStartedAt={view.photoStartedAt}
                onRestart={home}
                onSample={() => void run({ kind: 'fixture', fixtureId: NOTICE_FIXTURE_ID })}
                onAlreadyPaid={resultHandoff ? () => openTriage(resultHandoff, view) : undefined}
              />
            ) : null}

            {session ? (
              <div className="triage-host" hidden={view.name !== 'triage'}>
                <TriageWorkspace
                  key={session.key}
                  notice={session.notice}
                  livePhotoEnabled={__JUDGE_PHOTO_ENABLED__}
                  onBackToNotice={view.name === 'triage' && view.from ? () => setView(view.from!) : undefined}
                  onPhaseChange={onPhaseChange}
                />
              </div>
            ) : null}

            {view.name === 'case' ? (
              <CaseWorkspace
                onBackToSingleLetter={home}
                livePhotoEnabled={__JUDGE_PHOTO_ENABLED__}
              />
            ) : null}
          </main>

          {view.name === 'intake' ? (
            <footer className="footer">
              <p>
                Fictional demo letters only. Not legal or financial advice.{' '}
                <a href={REPO_URL}>Source</a>
              </p>
            </footer>
          ) : null}
        </div>
      </div>
    </>
  );
}
