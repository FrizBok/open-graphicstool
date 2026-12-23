// Spieluhr im Bereich „Live“: Start und Stopp, Abschnitte, Nachspielzeit, Zeitstrafen und Auszeit. Jeder Druck wirkt sofort.

import { useState } from 'preact/hooks';
import { anzeige, istSpielwert, spieluhrLaeuft, strafRest } from '../kern/spieluhr.ts';
import type { Feld, Felddaten, Spielwert } from '../kern/typen.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { dauerText } from './helfer.ts';
import { senden } from './verbindung.ts';

/** Wen ein Schnellknopf meint: was auf einer Ebene läuft oder eine vorbereitete Grafik. */
export type Ziel = { ebene: number } | { eintrag: string };

/** "23:15" oder "23.15" als Sekunden, null = keine Zeit. */
export function leseSpielzeit(text: string): number | null {
  const m = /^\s*(\d{1,3})\s*[:.,]\s*([0-5]?\d)\s*$/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function SpieluhrKnoepfe({ feld, daten, ziel }: { feld: Feld; daten: Felddaten; ziel: Ziel }) {
  const { tu, versatz, melde } = useDienste();
  const jetzt = useJetzt(versatz);
  const [zeit, setZeit] = useState('');
  const d = feld.spieluhr!;
  const wert = daten[feld.id];
  const w = istSpielwert(wert) ? wert : (feld.beispiel as Spielwert);
  const befehl = (b: Record<string, unknown>) => void tu(() => senden('/api/uhr', { ...ziel, feld: feld.id, ...b }));
  const laeuft = spieluhrLaeuft(d, w, jetzt);
  const a = anzeige(d, w, jetzt);
  const teams = d.teams.map((id, i) => String(daten[id] ?? '').trim() || ['Links', 'Rechts'][i]!);
  const [davor, danach] = [d.abschnitte[w.abschnitt - 1], d.abschnitte[w.abschnitt + 1]];
  const strafen = w.strafen.map((s) => ({ ...s, rest: strafRest(d, w, s, jetzt) })).filter((s) => s.rest > 0);
  const auszeit = w.auszeit && Math.ceil((w.auszeit.ende - jetzt) / 1000);

  const stelle = (e: Event) => {
    e.preventDefault();
    const sekunden = leseSpielzeit(zeit);
    if (sekunden === null) return melde('Schreib die Zeit wie 23:15.');
    befehl({ aktion: 'stellen', sekunden });
    setZeit('');
  };
  return (
    <div class="schnell spieluhr" role="group" aria-label={feld.label}>
      <div class="uhrzeile">
        <span class="uhrstand">
          <small>{d.abschnitte[w.abschnitt]?.name}</small>
          <b>{a.text}</b>
          {a.ueber && <span>+{a.ueber}</span>}
        </span>
        <button class={`knopf ${laeuft ? '' : 'haupt'}`} onClick={() => befehl({ aktion: laeuft ? 'anhalten' : 'start' })}>
          {laeuft ? 'Anhalten' : 'Start'}
        </button>
      </div>
      <div>
        <small>Zeit</small>
        {[-10, -1, 1, 10].map((n) => (
          <button class="knopf" key={n} aria-label={`Zeit ${Math.abs(n)} ${Math.abs(n) === 1 ? 'Sekunde' : 'Sekunden'} ${n < 0 ? 'zurück' : 'vor'}`} onClick={() => befehl({ aktion: 'plus', sekunden: n })}>
            {n < 0 ? `−${-n}` : `+${n}`}
          </button>
        ))}
        <form onSubmit={stelle}>
          <input aria-label="Zeit stellen" title="Zeit eintippen und mit Enter stellen" placeholder="mm:ss" value={zeit} onInput={(e) => setZeit(e.currentTarget.value)} />
        </form>
      </div>
      {d.abschnitte.length > 1 && (
        <div>
          <small>Weiter mit</small>
          {danach && (
            <button class="knopf" onClick={() => befehl({ aktion: 'abschnitt', plus: 1 })}>
              {danach.name}
            </button>
          )}
          {davor && (
            <button class="knopf still" onClick={() => befehl({ aktion: 'abschnitt', plus: -1 })}>
              Zurück zu {davor.name}
            </button>
          )}
        </div>
      )}
      {d.nachspielzeit && (
        <div>
          <small>Nachspielzeit</small>
          <button class="knopf" aria-label="Eine Minute weniger Nachspielzeit" disabled={w.nachspiel <= 0} onClick={() => befehl({ aktion: 'nachspiel', minuten: w.nachspiel - 1 })}>
            −1
          </button>
          <span class="stand">{w.nachspiel ? `+${w.nachspiel}` : 'keine'}</span>
          <button class="knopf" aria-label="Eine Minute mehr Nachspielzeit" onClick={() => befehl({ aktion: 'nachspiel', minuten: w.nachspiel + 1 })}>
            +1
          </button>
        </div>
      )}
      {(d.strafen.length > 0 || d.auszeit > 0) &&
        teams.map((name, team) => (
          <div key={team}>
            <small class="team" title={name}>
              {name}
            </small>
            {d.strafen.map((s) => (
              <button class="knopf" key={s} aria-label={`Zeitstrafe ${s / 60} Minuten für ${name}`} onClick={() => befehl({ aktion: 'strafe', team, sekunden: s })}>
                Strafe {s / 60}′
              </button>
            ))}
            {d.auszeit > 0 && (
              <button class="knopf" aria-label={`Auszeit für ${name}`} aria-pressed={w.auszeit?.team === team} onClick={() => befehl(w.auszeit?.team === team ? { aktion: 'auszeit-ende' } : { aktion: 'auszeit', team })}>
                {w.auszeit?.team === team ? `Auszeit ${dauerText(Math.max(0, auszeit!))}, beenden` : 'Auszeit'}
              </button>
            )}
            {strafen
              .filter((s) => s.team === team)
              .map((s) => (
                <button class="knopf an strafe" key={s.id} title="Zeitstrafe beenden" onClick={() => befehl({ aktion: 'strafe-weg', id: s.id })}>
                  {dauerText(s.rest)} ×
                </button>
              ))}
          </div>
        ))}
    </div>
  );
}
