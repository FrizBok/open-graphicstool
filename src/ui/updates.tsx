// Seite "Updates" im Dialog "Produktion und Ausgabe". Es gibt sie nur im installierten Programm und nur am Grafik-PC selbst.

import type { UpdateStand } from '../kern/typen.ts';
import type { Frage } from './dienste.ts';
import { aendern, ladeHoch, senden } from './verbindung.ts';

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
const NEUSTART = 'Danach startet das Grafiktool neu, das dauert etwa eine halbe Minute. So lange zeigen OBS, vMix und alle anderen Ausgaben keine Grafiken.';

/** Kurzer Stand für die Navigation. */
export function updateStand(u: UpdateStand): { text: string; an?: boolean } {
  if (u.phase === 'laedt') return { text: 'Lädt', an: true };
  if (u.phase === 'installiert') return { text: 'Installiert', an: true };
  if (u.neu) return { text: `Version ${u.neu.version} ist da`, an: true };
  if (u.fehler) return { text: 'Hat nicht geklappt', an: true };
  return { text: u.zuletzt ? 'Aktuell' : 'Noch nicht gesucht' };
}

export function UpdatesSeite({ updates: u, aufSendung, tu, fragen }: { updates: UpdateStand; aufSendung: boolean; tu: (fn: () => Promise<unknown>) => Promise<boolean>; fragen: (f: Frage) => Promise<boolean> }) {
  const beschaeftigt = u.phase !== 'bereit';
  const laeuft = u.phase === 'laedt' || u.phase === 'installiert';

  // Der Stand zeigt den Fehler schon auf dieser Seite, eine zweite Meldung braucht es nicht.
  const installiere = (weg: () => Promise<unknown>) => void weg().catch(() => {});
  const jetzt = async () => {
    if (await fragen({ titel: `Version ${u.neu!.version} installieren?`, text: `Das Update wird zuerst geladen (${mb(u.neu!.groesse)}). ${NEUSTART}`, ja: 'Installieren' })) installiere(() => senden('/api/updates/installieren'));
  };
  const ausDatei = async (feld: HTMLInputElement) => {
    const datei = feld.files?.[0];
    feld.value = '';
    if (!datei) return;
    if (await fragen({ titel: 'Aus Datei installieren?', text: `„${datei.name}“ ersetzt die laufende Version ${u.version}. ${NEUSTART}`, ja: 'Installieren' })) await tu(() => ladeHoch(`/api/updates/datei?name=${encodeURIComponent(datei.name)}`, datei));
  };

  return (
    <>
      {laeuft ? (
        <div class="innen" role="status">
          <p>{u.phase === 'installiert' ? 'Die neue Version wird installiert. Das Grafiktool startet gleich von selbst neu.' : u.neu ? `Version ${u.neu.version} wird geladen.` : 'Die Datei wird gelesen.'}</p>
          {u.phase === 'laedt' && u.neu && <progress aria-label="Fortschritt" value={u.anteil} />}
        </div>
      ) : (
        <>
          {u.fehler && <p role="alert">{u.fehler}</p>}
          {u.neu ? (
            <>
              <p>
                <b>Version {u.neu.version}</b> ist da, hier läuft {u.version}.
              </p>
              {u.neu.text && <p class="neuerungen leise">{u.neu.text}</p>}
              <div class="knopfreihe">
                <button class="knopf haupt" disabled={aufSendung || beschaeftigt} onClick={() => void jetzt()}>
                  Version {u.neu.version} installieren
                </button>
              </div>
            </>
          ) : (
            <p>{u.zuletzt ? `Version ${u.version} ist die neueste.` : `Hier läuft Version ${u.version}.${u.automatisch ? ' Gesucht wird, sobald Internet da ist.' : ''}`}</p>
          )}
          {aufSendung && <p class="leise">Installieren geht erst, wenn nichts mehr auf Sendung ist.</p>}
        </>
      )}

      <label class="haken">
        <input type="checkbox" checked={u.automatisch} onChange={(e) => void tu(() => aendern('/api/updates', { automatisch: e.currentTarget.checked }))} />
        Von selbst nach neuen Versionen suchen
      </label>
      <div class="knopfreihe">
        <button class="knopf" disabled={beschaeftigt} onClick={() => void tu(() => senden('/api/updates/suchen'))}>
          {u.phase === 'sucht' ? 'Sucht …' : 'Jetzt suchen'}
        </button>
      </div>

      <section>
        <header>
          <h3>Ohne Internet</h3>
          <label class="knopf" aria-disabled={aufSendung || beschaeftigt}>
            Update-Datei wählen
            <input type="file" hidden accept={u.endung.slice(u.endung.lastIndexOf('.'))} disabled={aufSendung || beschaeftigt} onChange={(e) => void ausDatei(e.currentTarget)} />
          </label>
        </header>
        <p class="leise">Zum Beispiel vom USB-Stick. Dieser PC braucht „Offline-Grafiktool-…-{u.endung}“.</p>
      </section>

      <p class="leise">
        Im Grafiktool stecken freie Bibliotheken.{' '}
        <a href="/lizenzen.txt" target="_blank" rel="noopener">
          Lizenzen ansehen
        </a>
      </p>
    </>
  );
}
