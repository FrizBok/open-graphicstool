// Rückgängig und Wiederholen in „Vorbereiten“: zwei Knöpfe und die gewohnten Tasten.

import { useLayoutEffect, useRef } from 'preact/hooks';

export type Richtung = 'zurueck' | 'vor';
export interface VerlaufStand {
  zurueck: string | null;
  vor: string | null;
}

const TASTE = /Mac/.test(navigator.platform) ? 'Cmd' : 'Strg';

/**
 * Strg + Z und Strg + Y, solange `an` gilt und kein Dialog offen ist. In einem Textfeld nimmt der Browser zuerst selbst
 * zurück, was dort seit dem Hineinklicken getippt wurde. Erst danach geht es mit den Schritten davor weiter.
 */
export function useVerlaufTasten(an: boolean, los: (r: Richtung) => void): void {
  const ruf = useRef(los);
  ruf.current = los;
  // Sofort beim Wechsel des Bereichs: Ein Effekt nach dem nächsten Bild nähme in Live noch einen Tastendruck an.
  useLayoutEffect(() => {
    if (!an) return;
    let anfang = '';
    const textfeld = (el: Element | null) => (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|number|url|email|tel|password)$/.test(el.type)) ? el : null);
    const hinein = () => (anfang = textfeld(document.activeElement)?.value ?? '');
    const taste = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      const richtung: Richtung | null = k === 'z' ? (e.shiftKey ? 'vor' : 'zurueck') : k === 'y' && !e.shiftKey ? 'vor' : null;
      if (!richtung) return;
      const feld = textfeld(document.activeElement);
      if (feld && feld.value !== anfang) return;
      e.preventDefault();
      if (!e.repeat) ruf.current(richtung);
    };
    hinein();
    addEventListener('focusin', hinein);
    addEventListener('keydown', taste);
    return () => {
      removeEventListener('focusin', hinein);
      removeEventListener('keydown', taste);
    };
  }, [an]);
}

export function VerlaufKnoepfe({ stand, onLos }: { stand: VerlaufStand; onLos: (r: Richtung) => void }) {
  return (
    <span class="verlauf">
      <button class="symbol" aria-label="Rückgängig" title={stand.zurueck ? `Rückgängig: ${stand.zurueck} (${TASTE} + Z)` : 'Nichts rückgängig zu machen'} disabled={!stand.zurueck} onClick={() => onLos('zurueck')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a3.5 3.5 0 0 1 0 7H6" />
        </svg>
      </button>
      <button class="symbol" aria-label="Wiederholen" title={stand.vor ? `Wiederholen: ${stand.vor} (${TASTE} + Y)` : 'Nichts zu wiederholen'} disabled={!stand.vor} onClick={() => onLos('vor')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M10 3l3.5 3.5L10 10M13 6.5H6.5a3.5 3.5 0 0 0 0 7H10" />
        </svg>
      </button>
    </span>
  );
}
