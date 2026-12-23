// Bereich "Vorlagen": alle Vorlagen der Produktion ansehen, ausprobieren, mit Claude neu bauen oder ändern.

import { useRef, useState } from 'preact/hooks';
import type { ImportErgebnis } from '../kern/import.ts';
import type { Felddaten, VorlagenInfo } from '../kern/typen.ts';
import { normalisiereUhr } from '../kern/uhr.ts';
import { Dialog } from './dialoge.tsx';
import { useDienste } from './dienste.ts';
import { Felder } from './felder.tsx';
import { aufloesungText, formularwerte } from './helfer.ts';
import { ApiFehler, holen, kopieren, loeschen, senden } from './verbindung.ts';
import { hatSchritte, Vorschau, type Fenster } from './vorschau.tsx';

const zustandText = (v: VorlagenInfo) => (v.einrichten ? 'Noch einrichten' : !v.vorlage ? 'Hat Fehler' : v.warnungen.length ? (v.warnungen.length === 1 ? '1 Hinweis' : `${v.warnungen.length} Hinweise`) : '');

export function VorlagenListe({ wahl, onWahl, onNeu, onUebernehmen }: { wahl: string | null; onWahl: (id: string) => void; onNeu: () => void; onUebernehmen: () => void }) {
  const { produktion } = useDienste();
  return (
    <>
      <header class="gestapelt">
        <button class="knopf voll" onClick={onNeu}>
          Mit Claude erstellen
        </button>
        <button class="knopf voll" onClick={onUebernehmen}>
          Aus anderer Produktion
        </button>
      </header>
      <div class="rolle vorlagenwahl">
        {produktion.vorlagen.map((v) => (
          <button key={v.id} class="zeile" aria-current={v.id === wahl ? 'true' : undefined} onClick={() => onWahl(v.id)}>
            <Vorschau vorlage={v.id} daten={v.vorlage ? beispielwerte(v) : {}} />
            <span>
              <span class="n">{v.vorlage?.name ?? v.id}</span>
              <span class="t">{zustandText(v) || `Ebene ${v.vorlage!.ebene}`}</span>
            </span>
          </button>
        ))}
        {!produktion.vorlagen.length && <p class="leerhinweis">Noch keine Vorlagen.</p>}
      </div>
    </>
  );
}

const beispielwerte = (v: VorlagenInfo): Felddaten => Object.fromEntries(v.vorlage!.felder.map((f) => [f.id, f.beispiel]));

/** Fehler und Hinweise so, dass Claude damit etwas anfangen kann. */
export const meldungFuerClaude = (name: string, meldungen: string[]) => `Das Grafiktool meldet zur Vorlage „${name}“:\n${meldungen.map((m) => `- ${m}`).join('\n')}\n\nBitte behebe das und schick mir die ganze Datei noch einmal.`;

export function VorlagenAnsicht({ info, onClaude, onEinrichten, onVideo, onGrafik }: { info: VorlagenInfo; onClaude: () => void; onEinrichten: () => void; onVideo: () => void; onGrafik: () => void }) {
  const { produktion, zustand, versatz, melde, tu, fragen } = useDienste();
  const { vorlage } = info;
  const [probe, setProbe] = useState<Felddaten>({});
  const [skriptfehler, setSkriptfehler] = useState('');
  const [amRand, setAmRand] = useState(false);
  const fenster = useRef<Fenster | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const aufSendung = zustand.ebenen.some((e) => e.vorlage === info.id);
  const nutzer = produktion.eintraege.filter((e) => e.vorlage === info.id).length;
  const meldungen = [...info.fehler, ...(skriptfehler ? [`Fehler beim Abspielen: ${skriptfehler}`] : []), ...info.warnungen];
  const daten = vorlage ? { ...beispielwerte(info), ...formularwerte(vorlage.felder, { ...beispielwerte(info), ...probe }) } : {};

  /** Aus- und wieder einblenden, so wie später auf Sendung. */
  const spieleAb = () => {
    clearTimeout(timer.current);
    try {
      void fenster.current?.stop?.();
    } catch (e) {
      setSkriptfehler(String((e as Error).message ?? e));
    }
    timer.current = setTimeout(() => {
      try {
        void fenster.current?.play?.();
      } catch (e) {
        setSkriptfehler(String((e as Error).message ?? e));
      }
    }, (vorlage?.ausblendDauer ?? 0) + 150);
  };
  const kopiere = () => void kopieren(meldungFuerClaude(vorlage?.name ?? info.id, meldungen)).then((ok) => melde(ok ? 'Kopiert. Füge den Text bei Claude ein.' : 'Kopieren hat nicht geklappt.', ok ? 'info' : 'fehler'));
  const loesche = async () => {
    const text = nutzer ? `${nutzer === 1 ? 'Eine vorbereitete Grafik benutzt' : `${nutzer} vorbereitete Grafiken benutzen`} diese Vorlage und ${nutzer === 1 ? 'lässt' : 'lassen'} sich danach nicht mehr zeigen.` : 'Keine vorbereitete Grafik benutzt sie.';
    if (await fragen({ titel: `Vorlage „${vorlage?.name ?? info.id}“ löschen?`, text: `${text} Mit „Rückgängig“ holst du sie zurück, solange das Programm läuft.`, ja: 'Löschen' })) await tu(() => loeschen(`/api/vorlagen/${encodeURIComponent(info.id)}`));
  };

  return (
    <>
      <section class="mitte" aria-label="Vorlage">
        <div>
          <h1>{vorlage?.name ?? info.id}</h1>
          <p class="unter leise">{vorlage ? [vorlage.beschreibung, `Ebene ${vorlage.ebene}, ${vorlage.anpassbar ? 'passt sich jeder Größe an' : aufloesungText(vorlage.aufloesung)}`].filter(Boolean).join(' ') : ''}</p>
        </div>
        {vorlage && (
          <>
            <Vorschau gross vorlage={info.id} daten={daten} onFenster={(f) => (fenster.current = f)} onFehler={setSkriptfehler} onRand={setAmRand} />
            <div class="nebeneinander knoepfe umbruch">
              <button class="knopf haupt" onClick={onGrafik}>
                Grafik daraus anlegen
              </button>
              <button class="knopf" onClick={spieleAb}>
                Animation abspielen
              </button>
              {hatSchritte(produktion.id, info.id) && (
                <button class="knopf" onClick={() => void fenster.current?.next?.()}>
                  Nächster Schritt
                </button>
              )}
              <button class="knopf" onClick={onClaude}>
                Mit Claude ändern
              </button>
              {info.video && (
                <button class="knopf" onClick={onVideo}>
                  Video und Texte einrichten
                </button>
              )}
            </div>
          </>
        )}
        {info.einrichten && (
          <>
            <p>Das ist eine HTML-Seite ohne Feldbeschreibung. Lege fest, welche Texte und Bilder sich ändern lassen, dann ist sie fertig.</p>
            <div>
              <button class="knopf haupt" onClick={onEinrichten}>
                Einrichten
              </button>
            </div>
          </>
        )}
        {amRand && <p class="leise">Ein Text steht sehr nah am Bildrand. Manche Fernseher und Player schneiden dort etwas ab.</p>}
        {!info.einrichten && meldungen.length > 0 && (
          <div class="hinweise">
            <h3>{vorlage && !skriptfehler ? 'Hinweise' : 'Fehler'}</h3>
            <ul>
              {meldungen.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <button class="knopf" onClick={kopiere}>
              Für Claude kopieren
            </button>
          </div>
        )}
      </section>
      <section class="form" aria-label="Ausprobieren">
        <div class="felder">
          {vorlage && vorlage.felder.length > 0 && (
            <>
              <p class="leise">Zum Ausprobieren, zum Beispiel mit sehr langen Texten. Hier wird nichts gespeichert.</p>
              <Felder
                vorlage={vorlage}
                daten={{ ...beispielwerte(info), ...probe }}
                kennung="probe"
                onFeld={(id, w) => setProbe((p) => ({ ...p, [id]: w }))}
                onUhr={(id, w) => {
                  const u = normalisiereUhr('uhrzeit' in w ? w.uhrzeit : w.dauer);
                  if (u) setProbe((p) => ({ ...p, [id]: 'uhrzeit' in w ? { ...u, modus: 'uhrzeit' } : { ...u, ziel: Date.now() + versatz + w.dauer * 1000 } }));
                }}
              />
            </>
          )}
        </div>
        <footer>
          <span />
          <button class="knopf still" disabled={aufSendung} title={aufSendung ? 'Diese Vorlage ist gerade auf Sendung' : ''} onClick={() => void loesche()}>
            Vorlage löschen
          </button>
        </footer>
      </section>
    </>
  );
}

/** Schickt eine Vorlage als Text an den Kern und fragt nach, bevor sie eine vorhandene ersetzt. null = abgebrochen. */
export async function schickeText(text: string, name: string, frageErsetzen: (meldung: string) => Promise<boolean>): Promise<ImportErgebnis | null> {
  try {
    return await senden<ImportErgebnis>('/api/vorlagen/text', { text, name });
  } catch (e) {
    if (!(e instanceof ApiFehler) || e.status !== 409) throw e;
    if (!(await frageErsetzen(e.message))) return null;
    return await senden<ImportErgebnis>('/api/vorlagen/text', { text, name, ersetzen: true });
  }
}

/** Zwei Schritte: Bauanleitung mitnehmen, Antwort zurückbringen. Mit `vorlage` geht es um eine vorhandene. */
export function MitClaude({ vorlage, onZu, onFertig }: { vorlage?: VorlagenInfo; onZu: () => void; onFertig: (e: ImportErgebnis) => void }) {
  const { fragen } = useDienste();
  const [text, setText] = useState('');
  const [kopiert, setKopiert] = useState<boolean | null>(null);
  const [anleitung, setAnleitung] = useState('');
  const [fehler, setFehler] = useState<string[]>([]);
  const [fehlerKopiert, setFehlerKopiert] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const name = vorlage?.vorlage?.name ?? vorlage?.id;

  const hole = async () => {
    try {
      const r = await holen<{ text: string }>(`/api/bauanleitung${vorlage ? `?vorlage=${encodeURIComponent(vorlage.id)}` : ''}`);
      setAnleitung(r.text);
      setKopiert(await kopieren(r.text));
    } catch (e) {
      setFehler([(e as Error).message]);
    }
  };
  const uebernimm = async (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return setFehler(['Füge zuerst die Antwort von Claude ein.']);
    setFehler([]);
    setFehlerKopiert(false);
    setLaeuft(true);
    try {
      const r = await schickeText(text, name ?? '', async (meldung) => !!vorlage || fragen({ titel: 'Vorhandene Vorlage ersetzen?', text: `${meldung} Deine vorbereiteten Grafiken und ihre Texte bleiben erhalten.`, ja: 'Ersetzen' }));
      if (r) return onFertig(r);
    } catch (err) {
      const m = err instanceof ApiFehler ? err.daten.meldungen : null;
      setFehler(Array.isArray(m) ? m.map(String) : [(err as Error).message]);
    }
    setLaeuft(false);
  };

  return (
    <Dialog titel={vorlage ? `„${name}“ mit Claude ändern` : 'Vorlage mit Claude erstellen'} onZu={onZu}>
      <ol class="anleitung">
        <li>
          <h3>{vorlage ? 'Vorlage kopieren' : 'Bauanleitung kopieren'}</h3>
          <p class="leise">
            {vorlage ? 'Kopiert die Vorlage mit einer Anleitung für Claude.' : 'Darin steht, was Claude über das Grafiktool und diese Produktion wissen muss.'} Füge den Text in einen neuen Chat ein und schreib darunter, {vorlage ? 'was anders werden soll' : 'was für eine Grafik du brauchst'}. Skizzen und Logos kannst du dort anhängen.
          </p>
          <div class="nebeneinander">
            <button class="knopf haupt" onClick={() => void hole()}>
              {vorlage ? 'Vorlage kopieren' : 'Bauanleitung kopieren'}
            </button>
            {kopiert && <span role="status">Kopiert</span>}
          </div>
          {kopiert === false && (
            <div class="feld">
              <p class="leise">Kopieren hat nicht geklappt. Markiere den Text und kopiere ihn von Hand.</p>
              <textarea readOnly rows={4} value={anleitung} onFocus={(e) => e.currentTarget.select()} />
            </div>
          )}
        </li>
        <li>
          <h3>Antwort hier einfügen</h3>
          <form class="innen" onSubmit={(e) => void uebernimm(e)}>
            <div class="feld antwort">
              <textarea aria-label="Antwort von Claude" rows={6} spellcheck={false} placeholder="<!DOCTYPE html> …" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            </div>
            {fehler.length > 0 && (
              <div role="alert" class="hinweise">
                <ul>
                  {fehler.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
                <button type="button" class="knopf" onClick={() => void kopieren(meldungFuerClaude(name ?? 'neu', fehler)).then(setFehlerKopiert)}>
                  {fehlerKopiert ? 'Kopiert' : 'Für Claude kopieren'}
                </button>
              </div>
            )}
            <div>
              <button class="knopf haupt" disabled={laeuft}>
                Vorlage übernehmen
              </button>
            </div>
          </form>
        </li>
      </ol>
      <p class="leise">Hast du die Antwort als Datei, zieh sie einfach in dieses Fenster. Mit Claude Code geht es noch direkter: Öffne es im Ordner „Produktionen“, neue Vorlagen erscheinen dann hier von selbst.</p>
    </Dialog>
  );
}
