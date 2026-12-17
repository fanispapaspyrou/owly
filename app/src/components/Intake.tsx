import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent, KeyboardEvent } from 'react';
import { APP_SAMPLES, NOTICE_FIXTURE_ID } from '../lib/fixtures';
import { liveStatus } from '../lib/extract';
import type { LiveStatus } from '../lib/extract';
import { PHOTO_ACCEPT, validatePhotoFile } from '../lib/photo';
import type { PhotoFileProblem } from '../lib/photo';
import { AlertTriangleIcon, ArrowRightIcon, CameraIcon, ChevronDownIcon, UploadIcon } from './icons';

interface IntakeProps {
  onText: (text: string) => void;
  onFixture: (fixtureId: string) => void;
  /** Present only in the loopback judge build. */
  onPhoto?: (file: File) => void;
  /** Isolated V3 bill-and-receipt comparison workspace entry. */
  onCompareCase?: () => void;
}

type Fixture = (typeof APP_SAMPLES)[number];
type Drawer = 'samples' | 'paste' | null;

/** Outcome tag for a sample, derived from its expected result — never hand-labeled. */
function outcomeOf(f: Fixture): { label: string; tone: 'success' | 'warning' | 'danger' } {
  if (f.expect?.injection) return { label: 'Hostile', tone: 'danger' };
  if (f.result.kind === 'failure') return { label: 'Refuses', tone: 'warning' };
  return { label: 'Full card', tone: 'success' };
}

/**
 * Intake: one calm focal action. With photo reading on, that is the photo
 * drop zone; otherwise the text box. Samples and pasting sit in a quiet
 * drawer underneath.
 */
export function Intake({ onText, onFixture, onPhoto, onCompareCase }: IntakeProps) {
  const [text, setText] = useState('');
  const [drag, setDrag] = useState(false);
  const [fileMessage, setFileMessage] = useState<string | null>(null);
  const [live, setLive] = useState<LiveStatus | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoProblem, setPhotoProblem] = useState<PhotoFileProblem | null>(null);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const previewUrlRef = useRef<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoMode = !!onPhoto;

  useEffect(() => {
    let alive = true;
    void liveStatus().then((s) => alive && setLive(s));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  const canSubmit = text.trim().length > 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSubmit) onText(text);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canSubmit) {
      event.preventDefault();
      onText(text);
    }
  }

  function clearPhoto() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPhotoPreviewUrl(null);
    setPhotoFile(null);
  }

  function selectPhotoFile(file: File) {
    const problem = validatePhotoFile(file);
    if (problem) {
      clearPhoto();
      setPhotoProblem(problem);
      setFileMessage(null);
      return;
    }
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setPhotoPreviewUrl(url);
    setPhotoFile(file);
    setPhotoProblem(null);
    setFileMessage(null);
  }

  function readFile(file: File | undefined) {
    if (!file) return;
    setFileMessage(null);
    const isText = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);
    if (isText) {
      clearPhoto();
      setPhotoProblem(null);
      void file.text().then((content) => {
        setText(content);
        setDrawer('paste');
      });
      return;
    }
    if (onPhoto) {
      selectPhotoFile(file);
      return;
    }
    clearPhoto();
    setPhotoProblem(null);
    setFileMessage(`“${file.name}” isn’t a text file. Paste the text or upload a .txt file.`);
  }

  function onTextFile(event: ChangeEvent<HTMLInputElement>) {
    readFile(event.target.files?.[0]);
    event.target.value = '';
  }

  function onPhotoInput(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) selectPhotoFile(file);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDrag(false);
    readFile(event.dataTransfer.files?.[0]);
  }

  function chooseAnother() {
    clearPhoto();
    setPhotoProblem(null);
    photoInputRef.current?.click();
  }

  const toggle = (next: Exclude<Drawer, null>) => setDrawer((d) => (d === next ? null : next));

  const composer = (
    <form className="composer" onSubmit={submit} aria-label="Paste a letter">
      <label htmlFor="letter-text" className="composer-label">The notice or letter</label>
      <textarea
        id="letter-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Paste the full text of the notice or letter…"
        aria-describedby="live-line"
      />
      <div className="composer-actions">
        <label className="btn btn--ghost file-trigger">
          <UploadIcon /> Upload .txt
          <input type="file" accept=".txt,.md,text/plain" onChange={onTextFile} />
        </label>
        <button type="submit" className="btn btn--primary" disabled={!canSubmit}>
          Explain this letter
          <ArrowRightIcon size={16} />
        </button>
      </div>
    </form>
  );

  return (
    <div
      className="intake enter"
      data-drag={drag}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={onDrop}
    >
      <section className="intake-hero" aria-labelledby="intake-title">
        <h1 id="intake-title" className="intake-title" data-view-heading tabIndex={-1}>
          {photoMode ? <>Photograph or drop <span className="hl">the notice</span></> : <>Drop or paste <span className="hl">the notice</span></>}
        </h1>
        <p className="intake-lead">See what it says, what to do and by when, then check your receipts against it. Every fact is marked on the page.</p>

        {photoMode && photoFile && photoPreviewUrl ? (
          <section className="confirm" aria-labelledby="photo-confirm-title">
            <div className="confirm-frame">
              <img className="confirm-img" src={photoPreviewUrl} alt="Preview of the page you chose" />
            </div>
            <div className="confirm-side">
              <h2 id="photo-confirm-title" className="confirm-title">Check this photo before reading</h2>
              <p className="confirm-note">The whole page should be visible and upright.</p>
              <div className="confirm-actions">
                <button type="button" className="btn btn--primary btn--lg" onClick={() => onPhoto?.(photoFile)} aria-describedby="photo-disclosure">
                  Read this photo
                </button>
                <button type="button" className="btn btn--secondary" onClick={chooseAnother}>Choose another</button>
              </div>
              <p className="confirm-disclosure" id="photo-disclosure">
                Read on this computer; the text then goes to Fireworks AI. Use the fictional demo letters only.
              </p>
            </div>
          </section>
        ) : photoMode ? (
          <label className="drop">
            <input ref={photoInputRef} type="file" accept={PHOTO_ACCEPT} aria-label="Upload photo" onChange={onPhotoInput} />
            <span className="drop-icon" aria-hidden="true"><CameraIcon size={28} /></span>
            <span className="drop-cta">Choose a photo</span>
            <span className="drop-hint">or drop it anywhere on this page · JPEG or PNG</span>
          </label>
        ) : (
          composer
        )}

        {photoProblem ? (
          <div className="problem" role="alert">
            <AlertTriangleIcon size={16} />
            <div>
              <p className="problem-title">{photoProblem.message}</p>
              <ul className="problem-list">
                {photoProblem.recovery.map((step) => <li key={step}>{step}</li>)}
              </ul>
            </div>
          </div>
        ) : null}
        {fileMessage ? (
          <p className="problem" role="status"><AlertTriangleIcon size={16} /> {fileMessage}</p>
        ) : null}

        <p className="live-line" id="live-line" data-live={live?.available ? 'on' : 'off'} hidden={!!photoFile}>
          <span className="live-dot" aria-hidden="true" />
          {live?.available ? 'Live reading on: text goes to Fireworks AI. Use fictional letters only.' : 'Live reading off. Sample letters still work.'}
        </p>
      </section>

      <nav className="drawer-links" aria-label="Other ways to start">
        <button type="button" className="drawer-link drawer-link--primary" onClick={() => onFixture(NOTICE_FIXTURE_ID)}>
          Try the €1,240 final notice <ArrowRightIcon size={14} />
        </button>
        <button type="button" className="drawer-link" aria-expanded={drawer === 'samples'} aria-controls="drawer-samples" onClick={() => toggle('samples')}>
          Try a sample letter <ChevronDownIcon size={14} />
        </button>
        {photoMode ? (
          <button type="button" className="drawer-link" aria-expanded={drawer === 'paste'} aria-controls="drawer-paste" onClick={() => toggle('paste')}>
            Paste text <ChevronDownIcon size={14} />
          </button>
        ) : null}
      </nav>

      <div id="drawer-samples" className="drawer" hidden={drawer !== 'samples'}>
        <ul className="samples" aria-label="Sample letters (fictional)">
          {APP_SAMPLES.map((f) => {
            const outcome = outcomeOf(f);
            return (
              <li key={f.id}>
                <button type="button" className="sample-card" onClick={() => onFixture(f.id)}>
                  <span className="sample-title">{f.title}</span>
                  <span className="sample-tags">
                    <span className="sample-tag" data-tone={outcome.tone}>{outcome.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {photoMode ? (
        <div id="drawer-paste" className="drawer" hidden={drawer !== 'paste'}>
          {composer}
        </div>
      ) : null}

      {onCompareCase ? (
        <section className="case-entry-card" aria-labelledby="case-entry-heading">
          <div className="case-entry-copy">
            <h2 id="case-entry-heading" className="case-entry-title">
              Already paid? Check the receipts first.
            </h2>
            <p className="case-entry-desc">
              Add up to five receipts. Owly reads them in parallel and finds the one whose payment reference matches the notice, digit by digit.
            </p>
          </div>
          <button type="button" className="btn btn--secondary" onClick={onCompareCase}>
            Check receipts
            <ArrowRightIcon size={16} />
          </button>
        </section>
      ) : null}
    </div>
  );
}
