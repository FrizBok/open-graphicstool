// Darts im Bereich „Live“: geworfene Punkte eintippen, Enter, der andere ist dran.

import { useRef, useState } from 'preact/hooks';
import { istDartswert } from '../kern/darts.ts';
import type { Dartswert, Feld, Felddaten } from '../kern/typen.ts';
import { useDienste } from './dienste.ts';
import type { Ziel } from './spieluhr.tsx';
import { senden } from './verbindung.ts';

export function DartsKnoepfe({ feld, daten, ziel }: { feld: Feld; daten: Felddaten; ziel: Ziel }) {
  const { tu, melde } = useDienste();
  const [punkte, setPunkte] = useState('');
  const eingabe = useRef<HTMLInputElement>(null);
  const wert = daten[feld.id];
  const w = istDartswert(wert) ? wert : (feld.beispiel as Dartswert);
  const namen = (feld.spieler ?? ['', '']).map((id, i) => String(daten[id] ?? '').trim() || `Spieler ${i + 1}`);
  const befehl = (b: Record<string, unknown>) => tu(() => senden('/api/darts', { ...ziel, feld: feld.id, ...b }));
  const wurf = async (p: number) => {
    if (await befehl({ aktion: 'wurf', punkte: p })) setPunkte('');
    eingabe.current?.focus();
  };
  const los = (e: Event) => {
    e.preventDefault();
    if (!/^\s*\d{1,3}\s*$/.test(punkte)) return melde('Schreib die Punkte der ganzen Aufnahme als Zahl von 0 bis 180.');
    void wurf(Number(punkte));
  };
  return (
    <div class="schnell darts" role="group" aria-label={feld.label}>
      {w.spieler.map((s, i) => (
        <button key={i} class="spieler" aria-pressed={w.dran === i} title={w.dran === i ? 'Wirft gerade' : 'Als Nächstes werfen lassen'} onClick={() => w.dran !== i && void befehl({ aktion: 'dran', spieler: i })}>
          <span>{namen[i]}</span>
          <small>{w.legsProSatz ? `${s.saetze} Sätze, ${s.legs} Legs` : `${s.legs} Legs`}</small>
          <b>{s.rest}</b>
        </button>
      ))}
      <form onSubmit={los}>
        <input ref={eingabe} inputMode="numeric" aria-label={`Punkte von ${namen[w.dran]}`} placeholder="Punkte" value={punkte} onInput={(e) => setPunkte(e.currentTarget.value)} />
        <button class="knopf haupt">Eintragen</button>
        <button type="button" class="knopf" onClick={() => void wurf(0)}>
          Keine
        </button>
      </form>
      <div>
        <button class="knopf still" disabled={!w.vorher.length} onClick={() => void befehl({ aktion: 'zurueck' })}>
          Letzte Eingabe zurück
        </button>
      </div>
      <details>
        <summary>Regeln</summary>
        <div>
          {[501, 301].map((p) => (
            <button key={p} class="knopf" aria-pressed={w.punkte === p} onClick={() => void befehl({ aktion: 'regeln', punkte: p })}>
              {p}
            </button>
          ))}
          <label>
            Legs je Satz
            <select value={String(w.legsProSatz)} onChange={(e) => void befehl({ aktion: 'regeln', legsProSatz: Number(e.currentTarget.value) })}>
              <option value="0">Ohne Sätze</option>
              {[2, 3, 4, 5].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button class="knopf" onClick={() => void befehl({ aktion: 'zuruecksetzen' })}>
          Spiel von vorn
        </button>
      </details>
    </div>
  );
}
