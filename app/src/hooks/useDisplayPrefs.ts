import { useLayoutEffect, useState } from 'react';

export interface DisplayPrefs {
  highContrast: boolean;
  largeText: boolean;
  toggleContrast: () => void;
  toggleLargeText: () => void;
}

const CONTRAST_KEY = 'plainpaper.contrast';
const TEXT_KEY = 'plainpaper.textsize';

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key);
    if (v === 'on') return true;
    if (v === 'off') return false;
  } catch {
    /* storage unavailable — fall through */
  }
  return fallback;
}

function prefersMoreContrast(): boolean {
  return window.matchMedia?.('(prefers-contrast: more)').matches ?? false;
}

/**
 * Display preferences: high contrast and large text.
 * Defaults respect the OS (prefers-contrast), then persist user choice.
 */
export function useDisplayPrefs(): DisplayPrefs {
  const [highContrast, setHighContrast] = useState(() =>
    readBool(CONTRAST_KEY, prefersMoreContrast()),
  );
  const [largeText, setLargeText] = useState(() => readBool(TEXT_KEY, false));

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (highContrast) root.dataset.contrast = 'high';
    else delete root.dataset.contrast;
    try {
      window.localStorage.setItem(CONTRAST_KEY, highContrast ? 'on' : 'off');
    } catch {
      /* ignore */
    }
  }, [highContrast]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (largeText) root.dataset.textsize = 'large';
    else delete root.dataset.textsize;
    try {
      window.localStorage.setItem(TEXT_KEY, largeText ? 'on' : 'off');
    } catch {
      /* ignore */
    }
  }, [largeText]);

  return {
    highContrast,
    largeText,
    toggleContrast: () => setHighContrast((v) => !v),
    toggleLargeText: () => setLargeText((v) => !v),
  };
}
