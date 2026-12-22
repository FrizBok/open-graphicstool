// Bereich "Vorbereiten": Liste der Grafiken, große Vorschau und Formular.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { MAZ_ID } from '../kern/maz.ts';
import { MAX_EBENE, MAX_STANDZEIT, type Eintrag, type Felddaten, type Feldwert } from '../kern/typen.ts';
import { useDienste } from './dienste.ts';
import { Felder, Kommit, type UhrEinstellung } from './felder.tsx';
import { GRUPPEN, aufloesungText, formularwerte, gleicherInhalt, gruppeAus, passtZurSuche, titelAusDaten, titelVon, unterzeile, vorlageVon } from './helfer.ts';
import { MazVorschau } from './maz.tsx';
import { aendern, loeschen, senden } from './verbindung.ts';
import { Vorschau } from './vorschau.tsx';

const TASTEN = [...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const pfad = (id: string) => `/api/eintraege/${encodeURIComponent(id)}`;

// ----- Liste links -----

export function GrafikListe({ wahl, onWahl, onNeu }: { wahl: string | null; onWahl: (id: string) => void; onNeu: () => void }) {
  const { produktion, zustand, tu } = useDienste();
  const [suche, setSuche] = useState('');
  const [zug, setZug] = useState<string | null>(null);
  const [ziel, setZiel] = useState<{ id: string; danach: boolean } | null>(null);
  const alle = produktion.eintraege;
  const treffer = alle.filter((e) => passtZurSuche(e, produktion, suche));
  const ablauf = alle.filter((e) => e.imAblauf);

  /** Setzt eine Grafik vor oder hinter eine andere und übernimmt deren Abschnitt. */
  const verschiebe = (id: string, nach: { id: string; danach: boolean }) => {
    if (id === nach.id) return;
    const ohne = alle.filter((e) => e.id !== id).map((e) => e.id);
    ohne.splice(ohne.indexOf(nach.id) + (nach.danach ? 1 : 0), 0, id);
    const imAblauf = alle.find((e) => e.id === nach.id)?.imAblauf;
    void tu(async () => {
      if (imAblauf !== undefined && imAblauf !== alle.find((e) => e.id === id)?.imAblauf) await aendern(pfad(id), { imAblauf });
      await aendern('/api/eintraege/reihenfolge', { ids: ohne });
    });
  };
  const tasten = (ev: KeyboardEvent, e: Eintrag) => {
    if (!ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
    ev.preventDefault();
    const abschnitt = alle.filter((x) => x.imAblauf === e.imAblauf);
    const nachbar = abschnitt[abschnitt.indexOf(e) + (ev.key === 'ArrowUp' ? -1 : 1)];
    if (nachbar) verschiebe(e.id, { id: nachbar.id, danach: ev.key === 'ArrowDown' });
  };

  const zeile = (e: Eintrag) => {
    const v = vorlageVon(produktion, e.vorlage);
    return (
      <button
        key={e.id}
        class={`zeile ${ziel?.id === e.id && zug !== e.id ? (ziel.danach ? 'ziel-danach' : 'ziel') : ''}`}
        aria-current={e.id === wahl ? 'true' : undefined}
        draggable
        title="Ziehen oder Alt und Pfeiltaste ändert die Reihenfolge"
        onClick={() => onWahl(e.id)}
        onKeyDown={(ev) => tasten(ev, e)}
        onDragStart={(ev) => {
          setZug(e.id);
          ev.dataTransfer?.setData('text/plain', e.id);
        }}
        onDragOver={(ev) => {
          if (!zug) return;
          ev.preventDefault();
          const r = ev.currentTarget.getBoundingClientRect();
          const danach = ev.clientY > r.top + r.height / 2;
          if (ziel?.id !== e.id || ziel.danach !== danach) setZiel({ id: e.id, danach });
        }}
        onDrop={(ev) => {
          if (!zug || !ziel) return;
          ev.preventDefault();
          verschiebe(zug, ziel);
        }}
        onDragEnd={() => {
          setZug(null);
          setZiel(null);
        }}
      >
        <span class="nr">{e.imAblauf ? ablauf.indexOf(e) + 1 : ''}</span>
        <Vorschau vorlage={e.vorlage} daten={e.daten} />
        <span>
          <span class="n">{titelVon(e, v)}</span>
          <span class="t">{unterzeile(e, produktion)}</span>
        </span>
        {zustand.ebenen.some((x) => x.eintrag === e.id) && <span class="pkt" role="img" aria-label="Auf Sendung" />}
      </button>
    );
  };
  const abschnitt = (titel: string, liste: Eintrag[]) =>
    liste.length > 0 && (
      <>
        <h2>{titel}</h2>
        {liste.map(zeile)}
      </>
    );

  return (
    <>
      <header>
        <input class="suche" type="search" placeholder="Suchen" aria-label="Grafik suchen" value={suche} onInput={(e) => setSuche(e.currentTarget.value)} />
        <button class="knopf" onClick={onNeu}>
          Neue Grafik
        </button>
      </header>
      <div class="rolle">
        {abschnitt('Ablauf', treffer.filter((e) => e.imAblauf))}
        {abschnitt('Jederzeit', treffer.filter((e) => !e.imAblauf))}
        {alle.length > 0 && treffer.length === 0 && <p class="leerhinweis">Keine Grafik gefunden.</p>}
      </div>
    </>
  );
}

// ----- Vorschau und Formular -----

/** Eine Grafik bearbeiten. Eingaben werden von selbst gespeichert, gehen aber nicht von selbst auf Sendung. */
export function Bearbeiten({ eintrag, frisch, onWahl }: { eintrag: Eintrag; frisch: boolean; onWahl: (id: string | null) => void }) {
  const { produktion, zustand, tu, merkeEintrag } = useDienste();
  const vorlage = vorlageVon(produktion, eintrag.vorlage);
  const info = produktion.vorlagen.find((v) => v.id === eintrag.vorlage);
  /** Was gerade im Formular steht und den gespeicherten Stand überdeckt, bis das Feld verlassen ist. */
  const [offen, setOffen] = useState<Felddaten>({});
  const ungesichert = useRef<Felddaten>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const formular = useRef<HTMLDivElement>(null);
  const [loeschText, setLoeschText] = useState('Löschen');

  const sichern = async (): Promise<boolean> => {
    clearTimeout(timer.current);
    const daten = ungesichert.current;
    if (!Object.keys(daten).length) return true;
    ungesichert.current = {};
    const ok = await tu(async () => merkeEintrag(await aendern<Eintrag>(pfad(eintrag.id), { daten })));
    if (!ok) ungesichert.current = { ...daten, ...ungesichert.current };
    return ok;
  };
  useEffect(() => () => void sichern(), []);
  // Vor dem ersten Bild, damit der Cursor nicht aus einem Feld springt, in das man schon geklickt hat.
  useLayoutEffect(() => {
    if (!frisch) return;
    const erstes = formular.current?.querySelector<HTMLInputElement>('input[type=text], textarea');
    erstes?.focus();
    erstes?.select();
  }, [frisch]);

  const setzeFeld = (id: string, w: Feldwert) => {
    ungesichert.current = { ...ungesichert.current, [id]: w };
    setOffen((o) => ({ ...o, [id]: w }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void sichern(), 400);
  };
  const feldVerlassen = async () => {
    if (await sichern()) setOffen((o) => Object.fromEntries(Object.entries(o).filter(([id]) => id in ungesichert.current)));
  };
  const setzeUhr = (feld: string, w: UhrEinstellung) => void tu(() => senden('/api/uhr', { eintrag: eintrag.id, feld, aktion: 'setzen', ...w }));
  const setze = (roh: Record<string, unknown>) => void tu(async () => merkeEintrag(await aendern<Eintrag>(pfad(eintrag.id), roh)));

  const daten = vorlage ? formularwerte(vorlage.felder, { ...eintrag.daten, ...offen }) : eintrag.daten;
  const titel = titelVon({ ...eintrag, daten }, vorlage);
  const laufend = zustand.ebenen.find((e) => e.eintrag === eintrag.id);
  const geaendert = !!laufend && !!vorlage && !gleicherInhalt(vorlage.felder, daten, laufend.daten);
  const anderesVerhaeltnis = vorlage && !vorlage.anpassbar && Math.abs(vorlage.aufloesung.breite / vorlage.aufloesung.hoehe - produktion.aufloesung.breite / produktion.aufloesung.hoehe) >= 0.01;

  const uebernehmen = async () => {
    if (await sichern()) setze({ aufSendung: true });
  };
  const loesche = () => {
    const kurz = (text: string) => {
      setLoeschText(text);
      setTimeout(() => setLoeschText('Löschen'), 2500);
    };
    if (laufend) return kurz('Erst ausblenden');
    if (loeschText !== 'Wirklich löschen?') return kurz('Wirklich löschen?');
    ungesichert.current = {};
    const i = produktion.eintraege.indexOf(eintrag);
    const danach = produktion.eintraege[i + 1] ?? produktion.eintraege[i - 1];
    void tu(async () => {
      await loeschen(pfad(eintrag.id));
      onWahl(danach?.id ?? null);
    });
  };
  const dupliziere = async () => {
    if (await sichern()) await tu(async () => onWahl((await senden<{ id: string }>(`${pfad(eintrag.id)}/duplizieren`)).id));
  };

  return (
    <>
      <section class="mitte" aria-label="Vorschau">
        <div>
          <h1>{titel}</h1>
          <p class="unter leise">{unterzeile({ ...eintrag, daten }, produktion)}</p>
        </div>
        {eintrag.vorlage === MAZ_ID ? <MazVorschau daten={daten} /> : <Vorschau gross vorlage={eintrag.vorlage} daten={daten} />}
        <div class="meldung">
          {geaendert ? (
            <>
              <p>Diese Grafik ist auf Sendung. Deine Änderung sieht dort noch niemand.</p>
              <button class="knopf haupt" onClick={() => void uebernehmen()}>
                Auf Sendung übernehmen
              </button>
            </>
          ) : (
            laufend && (
              <p class="leise">
                <span class="sendet" />
                Diese Grafik ist auf Sendung.
              </p>
            )
          )}
        </div>
        {!vorlage && (
          <p>
            Die Vorlage „{eintrag.vorlage}“ {info ? `hat Fehler: ${info.fehler.join(' ')}` : 'gibt es in dieser Produktion nicht mehr.'}
          </p>
        )}
        {anderesVerhaeltnis && (
          <p class="leise">
            Die Vorlage ist für {aufloesungText(vorlage.aufloesung)} gestaltet, die Produktion hat {aufloesungText(produktion.aufloesung)}. Deshalb bleibt ein Rand frei.
          </p>
        )}
        {info && info.vorlage && info.warnungen.length > 0 && (
          <details class="leise">
            <summary>{info.warnungen.length === 1 ? '1 Hinweis zur Vorlage' : `${info.warnungen.length} Hinweise zur Vorlage`}</summary>
            <ul>
              {info.warnungen.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section class="form" aria-label="Inhalt">
        <div class="felder" ref={formular} onFocusOut={() => void feldVerlassen()}>
          {vorlage && <Felder vorlage={vorlage} daten={{ ...eintrag.daten, ...offen }} kennung="feld" onFeld={setzeFeld} onUhr={setzeUhr} />}
          {laufend && vorlage?.felder.some((f) => f.typ === 'uhr') && <p class="leise klein">Eine neue Zeit gilt sofort auch auf Sendung.</p>}
          <details>
            <summary>Weitere Einstellungen</summary>
            <div class="innen">
              <div class="feld">
                <label for="x-name">Name in der Liste</label>
                <Kommit id="x-name" type="text" maxLength={200} wert={eintrag.name} placeholder={titelAusDaten(vorlage, daten) || vorlage?.name} onFertig={(name) => setze({ name })} />
              </div>
              <label class="haken">
                <input type="checkbox" checked={eintrag.imAblauf} onChange={(e) => setze({ imAblauf: e.currentTarget.checked })} />
                Im Ablauf verwenden
              </label>
              <div class="feld">
                <label for="x-taste">Taste im Bereich „Live“</label>
                <select id="x-taste" value={eintrag.taste} onChange={(e) => setze({ taste: e.currentTarget.value })}>
                  <option value="">Keine</option>
                  {TASTEN.map((t) => {
                    const besitzer = produktion.eintraege.find((e) => e.taste === t && e.id !== eintrag.id);
                    return (
                      <option key={t} value={t}>
                        {besitzer ? `${t} (bisher ${titelVon(besitzer, vorlageVon(produktion, besitzer.vorlage))})` : t}
                      </option>
                    );
                  })}
                </select>
                <p class="leise klein">Ein Druck blendet die Grafik ein, der nächste wieder aus.</p>
              </div>
              {eintrag.vorlage !== MAZ_ID && (
                <div class="feld">
                  <label for="x-standzeit">Blendet sich aus nach Sekunden</label>
                  <Kommit
                    id="x-standzeit"
                    type="number"
                    min="0"
                    max={MAX_STANDZEIT}
                    wert={eintrag.standzeit === null ? '' : String(eintrag.standzeit)}
                    placeholder="Bleibt stehen"
                    onFertig={(w) => setze({ standzeit: w.trim() ? Number(w) : null })}
                  />
                </div>
              )}
              <div class="feld">
                <label for="x-gruppe">Überschrift in der Übersicht</label>
                <Kommit id="x-gruppe" type="text" maxLength={200} list="x-gruppen" wert={eintrag.gruppe} placeholder={gruppeAus(vorlage)} onFertig={(gruppe) => setze({ gruppe })} />
                <datalist id="x-gruppen">
                  {[...new Set([...produktion.eintraege.map((e) => e.gruppe).filter(Boolean), ...GRUPPEN])].map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
              </div>
              <div class="feld">
                <label for="x-ebene">Ebene</label>
                <select id="x-ebene" disabled={!!laufend} value={String(eintrag.ebene ?? '')} onChange={(e) => setze({ ebene: e.currentTarget.value ? Number(e.currentTarget.value) : null })}>
                  <option value="">Wie die Vorlage ({vorlage?.ebene ?? 1})</option>
                  {Array.from({ length: MAX_EBENE }, (_, i) => String(i + 1)).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <p class="leise klein">Auf einer Ebene ist immer nur eine Grafik zu sehen. Höhere Ebenen liegen oben.</p>
              </div>
            </div>
          </details>
        </div>
        <footer>
          <button class="knopf still" onClick={() => void dupliziere()}>
            Duplizieren
          </button>
          <button class="knopf still" onClick={loesche}>
            {loeschText}
          </button>
        </footer>
      </section>
    </>
  );
}
