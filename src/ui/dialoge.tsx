// Dialoge: Rückfrage und neue Grafik. „Produktion und Ausgabe“ steht in produktion.tsx.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { useDienste, type Frage } from './dienste.ts';
import { MAZ_ID } from '../kern/maz.ts';
import { startwerte } from './helfer.ts';
import { Vorschau } from './vorschau.tsx';

export function Dialog({ titel, zu = 'Schließen', schmal = false, breit = false, onZu, children }: { titel: string; zu?: string; schmal?: boolean; breit?: boolean; onZu: () => void; children: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} class={schmal ? 'schmal' : breit ? 'breit' : ''} aria-label={titel} onCancel={(e) => (e.preventDefault(), onZu())}>
      <header>
        <h2>{titel}</h2>
        <button class="knopf still" onClick={onZu}>
          {zu}
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Rueckfrage({ frage, onAntwort }: { frage: Frage; onAntwort: (ja: boolean) => void }) {
  return (
    <Dialog schmal titel={frage.titel} zu="Abbrechen" onZu={() => onAntwort(false)}>
      <p>{frage.text}</p>
      <button class="knopf haupt" onClick={() => onAntwort(true)}>
        {frage.ja}
      </button>
    </Dialog>
  );
}

export function NeueGrafik({ onWahl, onZu, onImport }: { onWahl: (vorlage: string) => void; onZu: () => void; onImport: () => void }) {
  const { produktion, zeigeVorlage } = useDienste();
  const gut = produktion.vorlagen.filter((v) => v.vorlage);
  const kaputt = produktion.vorlagen.filter((v) => !v.vorlage);
  return (
    <Dialog titel="Welche Grafik möchtest du anlegen?" zu="Abbrechen" onZu={onZu}>
      <div class="kacheln">
        {gut.map((v) => (
          <button key={v.id} class="kachel" title={v.vorlage!.beschreibung} onClick={() => onWahl(v.id)}>
            <Vorschau vorlage={v.id} daten={startwerte(v.vorlage!)} />
            <span class="n">{v.vorlage!.name}</span>
          </button>
        ))}
        <button class="kachel" onClick={() => onWahl(MAZ_ID)}>
          <span class="bild filmbild" aria-hidden="true">
            <svg viewBox="0 0 160 90">
              <path d="M66 27v36l31-18z" />
            </svg>
          </span>
          <span class="n">MAZ</span>
          <span class="t">Fertiges Video mit Ton</span>
        </button>
      </div>
      {gut.length === 0 && (
        <>
          <p class="abstand">Für alle anderen Grafiken fehlt noch eine Vorlage. Erstelle eine unter „Vorlagen“ mit Claude oder importiere ein Grafikpaket.</p>
          <button class="knopf haupt" onClick={onImport}>
            Importieren
          </button>
        </>
      )}
      {kaputt.length > 0 && (
        <div class="kaputt">
          <p>
            {kaputt.length === 1 ? `Die Vorlage „${kaputt[0]!.id}“ ist` : `${kaputt.length} Vorlagen sind`} noch nicht fertig oder {kaputt.length === 1 ? 'hat' : 'haben'} Fehler.
          </p>
          <button class="knopf" onClick={() => zeigeVorlage(kaputt[0]!.id)}>
            Ansehen
          </button>
        </div>
      )}
    </Dialog>
  );
}
