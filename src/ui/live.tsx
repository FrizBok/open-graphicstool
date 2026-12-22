// Bereich "Live": alle Grafiken als Übersicht oder Ablauf, daneben das Sendebild und alles, was gerade läuft.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { EbeneAusgabe, Eintrag, Feld, Felddaten, Uhrwert } from '../kern/typen.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { Felder, type UhrEinstellung } from './felder.tsx';
import { dauerText, gruppiert, passtZurSuche, restSekunden, titelAusDaten, titelVon, uhrzeitIn, unterzeile, vorlageVon } from './helfer.ts';
import { MazBedienung, MazRest } from './maz.tsx';
import { aendern, senden } from './verbindung.ts';
import { Vorschau, hatSchritte } from './vorschau.tsx';

export type Sicht = 'uebersicht' | 'ablauf';

export function Live({ sicht, onSicht }: { sicht: Sicht; onSicht: (s: Sicht) => void }) {
  const { produktion, zustand, tu } = useDienste();
  const [suche, setSuche] = useState('');
  const unterwegs = useRef(false);

  /** „Auf Sendung“, bei einer MAZ mit ihrer Restzeit. */
  const sendeText = (id: string) => {
    const film = zustand.ebenen.find((e) => e.eintrag === id && e.maz);
    return film ? (
      <>
        Auf Sendung, <MazRest ebene={film} />
      </>
    ) : (
      'Auf Sendung'
    );
  };
  const laeuft = (id: string) => zustand.ebenen.some((e) => e.eintrag === id);
  const umschalten = (id: string) => void tu(() => senden(`/api/eintraege/${encodeURIComponent(id)}/umschalten`));

  const allesAus = () => void (zustand.ebenen.length > 0 && tu(() => senden('/api/sendung/aus')));

  const ablauf = produktion.eintraege.filter((e) => e.imAblauf);
  const stelle = produktion.eintraege.findIndex((e) => e.id === zustand.ablaufPosition);
  const naechster = produktion.eintraege.slice(stelle + 1).find((e) => e.imAblauf);

  const weiter = async () => {
    if (unterwegs.current || !naechster) return;
    unterwegs.current = true;
    await tu(() => senden('/api/sendung/ablauf-weiter'));
    unterwegs.current = false;
  };
  const tastendruck = useRef<(e: KeyboardEvent) => void>(() => {});
  tastendruck.current = (e) => {
    const ziel = e.target as Element;
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || ziel.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
    let befehl: (() => void) | undefined;
    if (e.code === 'Space') {
      // Auf einem Knopf löst die Leertaste den Knopf aus.
      if (sicht === 'ablauf' && !ziel.closest('button, summary')) befehl = () => void weiter();
    } else if (e.key === 'Delete') befehl = allesAus;
    else {
      const eintrag = produktion.eintraege.find((x) => x.taste && x.taste === e.key.toUpperCase());
      if (eintrag) befehl = () => umschalten(eintrag.id);
    }
    if (!befehl) return;
    e.preventDefault();
    befehl();
  };
  // Vor dem ersten Bild anmelden, sonst ginge ein Tastendruck direkt nach dem Wechsel zu "Live" verloren.
  useLayoutEffect(() => {
    const taste = (e: KeyboardEvent) => tastendruck.current(e);
    addEventListener('keydown', taste);
    return () => removeEventListener('keydown', taste);
  }, []);

  const kachel = (e: Eintrag) => {
    const v = vorlageVon(produktion, e.vorlage);
    const an = laeuft(e.id);
    return (
      <button key={e.id} class={`kachel ${an ? 'an' : ''}`} aria-pressed={an} aria-keyshortcuts={e.taste || undefined} disabled={!v && !an} onClick={() => umschalten(e.id)}>
        <Vorschau vorlage={e.vorlage} daten={e.daten} />
        <span class="n">
          {titelVon(e, v)}
          <Taste taste={e.taste} />
        </span>
        <span class="t">{an ? sendeText(e.id) : unterzeile(e, produktion)}</span>
      </button>
    );
  };
  const schritt = (e: Eintrag) => {
    const v = vorlageVon(produktion, e.vorlage);
    const an = laeuft(e.id);
    const war = produktion.eintraege.indexOf(e) <= stelle;
    return (
      <button key={e.id} class={`schritt ${an ? 'an' : war ? 'war' : ''} ${e === naechster ? 'dran' : ''}`} aria-pressed={an} aria-keyshortcuts={e.taste || undefined} disabled={!v && !an} onClick={() => umschalten(e.id)}>
        <span class="nr">{ablauf.indexOf(e) + 1}</span>
        <Vorschau vorlage={e.vorlage} daten={e.daten} />
        <span>
          <span class="n">
            {titelVon(e, v)}
            <Taste taste={e.taste} />
          </span>
          <span class="t">{unterzeile(e, produktion)}</span>
        </span>
        <span class="stand">{an ? sendeText(e.id) : e === naechster ? 'Als Nächstes' : ''}</span>
      </button>
    );
  };

  const treffer = (sicht === 'ablauf' ? ablauf : produktion.eintraege).filter((e) => passtZurSuche(e, produktion, suche));
  const jederzeit = produktion.eintraege.filter((e) => !e.imAblauf);
  return (
    <main id="live">
      <section class="alle">
        <header>
          <div class="reiter" role="tablist" aria-label="Ansicht">
            <button role="tab" aria-selected={sicht === 'uebersicht'} onClick={() => onSicht('uebersicht')}>
              Übersicht
            </button>
            <button role="tab" aria-selected={sicht === 'ablauf'} onClick={() => onSicht('ablauf')}>
              Ablauf
            </button>
          </div>
          {sicht === 'ablauf' && zustand.ablaufPosition && (
            <button class="knopf still" title="Der Ablauf beginnt wieder mit der ersten Grafik. Auf Sendung ändert sich nichts." onClick={() => void tu(() => senden('/api/sendung/ablauf-position', { eintrag: null }))}>
              Von vorn beginnen
            </button>
          )}
          <input class="suche" type="search" placeholder="Suchen" aria-label="Grafik suchen" value={suche} onInput={(e) => setSuche(e.currentTarget.value)} />
        </header>
        <div class="rolle">
          {sicht === 'uebersicht'
            ? gruppiert(treffer, produktion).map((g) => (
                <section class="gruppe" key={g.name}>
                  <h2>{g.name}</h2>
                  <div class="kacheln">{g.eintraege.map(kachel)}</div>
                </section>
              ))
            : treffer.map(schritt)}
          {treffer.length === 0 && <p class="leerhinweis">{suche ? 'Keine Grafik gefunden.' : 'Noch keine Grafik vorbereitet. Lege sie im Bereich „Vorbereiten“ an.'}</p>}
        </div>
      </section>

      <section class="regie" aria-label="Regie">
        <Sendebild />
        <div>
          <h2>Auf Sendung</h2>
          <div class="laeuft">
            {[...zustand.ebenen].reverse().map((e) => (
              <Laufend key={e.instanz} ebene={e} />
            ))}
            {zustand.ebenen.length === 0 && <p class="leerhinweis">Gerade ist nichts eingeblendet.</p>}
          </div>
        </div>
        {sicht === 'ablauf' && jederzeit.length > 0 && (
          <div>
            <h2>Jederzeit</h2>
            <div class="jederzeit">
              {jederzeit.map((e) => (
                <button key={e.id} class={`knopf ${laeuft(e.id) ? 'an' : ''}`} aria-pressed={laeuft(e.id)} onClick={() => umschalten(e.id)}>
                  {titelVon(e, vorlageVon(produktion, e.vorlage))}
                  <Taste taste={e.taste} />
                </button>
              ))}
            </div>
          </div>
        )}
        <div class="unten">
          {sicht === 'ablauf' && (
            <button class="weiter" disabled={!naechster} onClick={() => void weiter()}>
              {naechster ? (
                <>
                  <span>
                    <b>Weiter</b>
                    <small>{[titelVon(naechster, vorlageVon(produktion, naechster.vorlage)), unterzeile(naechster, produktion)].filter(Boolean).join(', ')}</small>
                  </span>
                  <kbd>Leertaste</kbd>
                </>
              ) : (
                <span>
                  <b>{ablauf.length ? 'Ablauf zu Ende' : 'Ablauf ist leer'}</b>
                  <small>{ablauf.length ? 'Klick auf eine Grafik, um dort weiterzumachen' : 'Grafiken kommen unter „Vorbereiten“ in den Ablauf'}</small>
                </span>
              )}
            </button>
          )}
          <button class="knopf alles" disabled={zustand.ebenen.length === 0} onClick={allesAus}>
            Alles ausblenden
            <kbd aria-hidden="true">Entf</kbd>
          </button>
        </div>
      </section>
    </main>
  );
}

/** Tastenkürzel einer Grafik. */
const Taste = ({ taste }: { taste: string }) => (taste ? <kbd title={`Taste ${taste} blendet ein und aus`}>{taste}</kbd> : null);

/** Die Ausgabeseite verkleinert: genau das Bild, das OBS bekommt. */
function Sendebild() {
  const { produktion } = useDienste();
  const { breite, hoehe } = produktion.aufloesung;
  return (
    <div class="bild sendebild" style={{ aspectRatio: `${breite} / ${hoehe}`, '--verhaeltnis': String(breite / hoehe) }}>
      <iframe src="/ausgabe?vorschau" title="Bild auf Sendung" tabIndex={-1} />
    </div>
  );
}

/** Eine laufende Grafik mit allem, was man an ihr ändern kann. */
function Laufend({ ebene }: { ebene: EbeneAusgabe }) {
  const { produktion, tu, versatz, zeigeLogos, merkeEintrag } = useDienste();
  const vorlage = vorlageVon(produktion, ebene.vorlage);
  const eintrag = produktion.eintraege.find((e) => e.id === ebene.eintrag);
  const [entwurf, setEntwurf] = useState<Felddaten | null>(null);
  const neueUhren = useRef<Record<string, UhrEinstellung>>({});
  const formular = useRef<HTMLFormElement>(null);

  const titel = eintrag ? titelVon({ ...eintrag, daten: ebene.daten }, vorlage) : titelAusDaten(vorlage, ebene.daten) || ebene.name;
  const uhren = vorlage?.felder.filter((f) => f.typ === 'uhr') ?? [];
  const zahlen = vorlage?.felder.filter((f) => f.knoepfe && (!f.wenn || String(ebene.daten[f.wenn.feld] ?? '') === f.wenn.wert)) ?? [];
  const liste = vorlage?.felder.filter((f) => f.typ === 'liste').map((f) => String(ebene.daten[f.id] ?? '')).find((id) => produktion.listen.some((l) => l.id === id));

  const oeffne = () => {
    neueUhren.current = {};
    setEntwurf(ebene.daten);
  };
  const offen = entwurf !== null;
  // Vor dem ersten Bild, damit der Cursor nicht aus einem Feld springt, in das man schon geklickt hat.
  useLayoutEffect(() => {
    if (offen) formular.current?.querySelector<HTMLElement>('input, textarea, select')?.focus();
  }, [offen]);
  const uebernehmen = async (e: Event) => {
    e.preventDefault();
    if (!entwurf || !vorlage) return;
    const daten = Object.fromEntries(vorlage.felder.filter((f) => f.typ !== 'uhr').map((f) => [f.id, entwurf[f.id]!]));
    const ok = await tu(async () => {
      for (const [feld, w] of Object.entries(neueUhren.current)) await senden('/api/uhr', { ebene: ebene.ebene, feld, aktion: 'setzen', ...w });
      if (eintrag) merkeEintrag(await aendern<Eintrag>(`/api/eintraege/${encodeURIComponent(eintrag.id)}`, { daten, aufSendung: true }));
      else await senden('/api/sendung/aktualisieren', { ebene: ebene.ebene, daten: { ...ebene.daten, ...daten } });
    });
    if (ok) setEntwurf(null);
  };
  const stelleUhrImEntwurf = (feld: string, w: UhrEinstellung) => {
    neueUhren.current[feld] = w;
    const alt = entwurf?.[feld] as Uhrwert;
    setEntwurf({ ...entwurf, [feld]: 'uhrzeit' in w ? { ...alt, modus: 'uhrzeit', uhrzeit: w.uhrzeit } : { ...alt, modus: 'dauer', dauer: w.dauer } });
  };

  return (
    <div class="lauf">
      <span>
        <span class="n">{titel}</span>
        <span class="t">
          {vorlage && vorlage.name !== titel ? vorlage.name : ''}
          {ebene.bis !== null && <Restzeit bis={ebene.bis} versatz={versatz} />}
        </span>
      </span>
      {!entwurf && vorlage && vorlage.felder.length > 0 && (
        <button class="knopf still" onClick={oeffne}>
          Ändern
        </button>
      )}
      <button class="knopf" onClick={() => void tu(() => senden('/api/sendung/ausblenden', { ebene: ebene.ebene }))}>
        Ausblenden
      </button>
      {entwurf && vorlage ? (
        <form ref={formular} onSubmit={(e) => void uebernehmen(e)}>
          <Felder vorlage={vorlage} daten={entwurf} kennung={`live-${ebene.ebene}`} onFeld={(id, w) => setEntwurf((d) => ({ ...d, [id]: w }))} onUhr={stelleUhrImEntwurf} />
          <footer>
            <button class="knopf haupt">Übernehmen</button>
            <button type="button" class="knopf still" onClick={() => setEntwurf(null)}>
              Abbrechen
            </button>
          </footer>
        </form>
      ) : (
        <>
          {ebene.maz && <MazBedienung ebene={ebene} eintrag={eintrag} />}
          {uhren.map((f) => (
            <UhrKnoepfe key={f.id} feld={f} ebene={ebene} mitName={uhren.length > 1} />
          ))}
          {zahlen.map((f) => (
            <ZahlKnoepfe key={f.id} feld={f} ebene={ebene} />
          ))}
          {(liste || hatSchritte(produktion.id, ebene.vorlage)) && (
            <div class="schnell">
              <div>
                {hatSchritte(produktion.id, ebene.vorlage) && (
                  <button class="knopf" onClick={() => void tu(() => senden('/api/sendung/weiter', { ebene: ebene.ebene }))}>
                    {liste ? 'Nächstes Logo' : 'Weiterblättern'}
                  </button>
                )}
                {liste && (
                  <button class="knopf" onClick={() => zeigeLogos(liste)}>
                    Logos verwalten
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Schnellknöpfe für eine Zahl, zum Beispiel Tore oder den nächsten Programmpunkt. */
function ZahlKnoepfe({ feld, ebene }: { feld: Feld; ebene: EbeneAusgabe }) {
  const { tu } = useDienste();
  const wert = Number(ebene.daten[feld.id] ?? feld.beispiel);
  const zaehle = (plus: number) => void tu(() => senden('/api/zahl', { ebene: ebene.ebene, feld: feld.id, plus }));
  const schritt = feld.schritt ?? 1;
  return (
    <div class="schnell zahl">
      <small>{feld.label.replace(/\s*\(.*\)$/, '')}</small>
      <div>
        <button class="knopf" disabled={feld.min !== undefined && wert <= feld.min} onClick={() => zaehle(-schritt)}>
          {feld.knoepfe!.minus}
        </button>
        <span class="stand">{wert}</span>
        <button class="knopf" disabled={feld.max !== undefined && wert >= feld.max} onClick={() => zaehle(schritt)}>
          {feld.knoepfe!.plus}
        </button>
      </div>
    </div>
  );
}

function Restzeit({ bis, versatz }: { bis: number; versatz: number }) {
  const jetzt = useJetzt(versatz);
  return <span> geht in {Math.max(0, Math.ceil((bis - jetzt) / 1000))} s aus</span>;
}

/** Countdown per Knopfdruck ändern. Jeder Druck wirkt sofort auf Sendung. */
function UhrKnoepfe({ feld, ebene, mitName }: { feld: Feld; ebene: EbeneAusgabe; mitName: boolean }) {
  const { tu, versatz } = useDienste();
  const jetzt = useJetzt(versatz);
  const uhr = (typeof ebene.daten[feld.id] === 'object' ? ebene.daten[feld.id] : feld.beispiel) as Uhrwert;
  const befehl = (b: Record<string, unknown>) => void tu(() => senden('/api/uhr', { ebene: ebene.ebene, feld: feld.id, ...b }));
  const plus = (min: number) => (
    <button class="knopf" aria-label={`${Math.abs(min)} ${Math.abs(min) === 1 ? 'Minute' : 'Minuten'} ${min < 0 ? 'früher' : 'später'}`} disabled={uhr.modus === 'uhrzeit' && !uhr.uhrzeit} onClick={() => befehl({ aktion: 'plus', sekunden: min * 60 })}>
      {min < 0 ? `−${-min}` : `+${min}`}
    </button>
  );
  const abJetzt = (min: number) => befehl(uhr.modus === 'uhrzeit' ? { aktion: 'setzen', uhrzeit: uhrzeitIn(min, Date.now() + versatz) } : { aktion: 'setzen', dauer: min * 60, starten: true });
  return (
    <div class="schnell">
      {mitName && <small>{feld.label}</small>}
      <div>
        <small>{uhr.modus === 'uhrzeit' ? 'Bis' : uhr.ziel === null ? 'Steht bei' : 'Noch'}</small>
        {plus(-5)}
        {plus(-1)}
        <span class="stand">{uhr.modus === 'uhrzeit' ? uhr.uhrzeit || '--:--' : dauerText(restSekunden(uhr, jetzt))}</span>
        {plus(1)}
        {plus(5)}
      </div>
      <div>
        <small>Ab jetzt</small>
        {[5, 10, 15, 30].map((n) => (
          <button class="knopf" key={n} onClick={() => abJetzt(n)}>
            {n} Min.
          </button>
        ))}
      </div>
      {uhr.modus === 'dauer' && (
        <div>
          <small />
          <button class="knopf" onClick={() => befehl({ aktion: uhr.ziel === null ? 'start' : 'anhalten' })}>
            {uhr.ziel === null ? 'Start' : 'Anhalten'}
          </button>
          <button class="knopf" onClick={() => befehl({ aktion: 'zuruecksetzen' })}>
            Zurücksetzen
          </button>
        </div>
      )}
    </div>
  );
}
