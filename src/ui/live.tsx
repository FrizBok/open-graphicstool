// Bereich "Live": alle Grafiken als Übersicht oder Ablauf, daneben das Sendebild und alles, was gerade läuft.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { EbeneAusgabe, Eintrag, Feld, Felddaten, Uhrwert } from '../kern/typen.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { eintragPfad, useEntwurf } from './entwurf.ts';
import { istSpielwert } from '../kern/spieluhr.ts';
import { spotFeld } from '../kern/spots.ts';
import { Felder, type UhrEinstellung } from './felder.tsx';
import { DartsKnoepfe } from './darts.tsx';
import { SpieluhrKnoepfe, type Ziel } from './spieluhr.tsx';
import { bedingungGilt, dauerText, formularwerte, gruppiert, istUhrfeld, passtZurSuche, restSekunden, titelAusDaten, titelVon, uhrzeitIn, unterzeile, vorlageVon } from './helfer.ts';
import { MazBedienung, MazRest } from './maz.tsx';
import { aendern, senden } from './verbindung.ts';
import { Vorschau, hatSchritte } from './vorschau.tsx';
import { WerbeBedienung } from './werbung.tsx';

export type Sicht = 'uebersicht' | 'ablauf';

export function Live({ sicht, onSicht }: { sicht: Sicht; onSicht: (s: Sicht) => void }) {
  const { produktion, zustand, tu } = useDienste();
  const [suche, setSuche] = useState('');
  const unterwegs = useRef(false);
  /** Welche Grafik der Stift geöffnet hat. Läuft sie schon, öffnet sich das Formular bei „Auf Sendung“. */
  const [stift, setStift] = useState<{ id: string; laeuft: boolean } | null>(null);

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

  const zuAendern = stift && !stift.laeuft && !laeuft(stift.id) ? produktion.eintraege.find((e) => e.id === stift.id) : undefined;
  // Geht die Grafik auf Sendung, ist das Ändern davor vorbei. Sonst ginge das Formular nach dem Ausblenden wieder auf.
  const vorbei = !!stift && !stift.laeuft && laeuft(stift.id);
  useLayoutEffect(() => {
    if (vorbei) setStift(null);
  }, [vorbei]);
  const stiftKnopf = (e: Eintrag) =>
    !!vorlageVon(produktion, e.vorlage)?.felder.length && (
      <button
        class="stift"
        aria-label={`${titelVon(e, vorlageVon(produktion, e.vorlage))} bearbeiten`}
        aria-expanded={zuAendern === e}
        title={laeuft(e.id) ? 'Ändern' : 'Ändern, ohne einzublenden'}
        onClick={() => setStift(zuAendern === e ? null : { id: e.id, laeuft: laeuft(e.id) })}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 13.5l.7-3.1 7.6-7.6a1.3 1.3 0 0 1 1.8 0l.6.6a1.3 1.3 0 0 1 0 1.8l-7.6 7.6zM9.6 4l2.4 2.4" />
        </svg>
      </button>
    );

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
      <div class="mitstift" key={e.id}>
        <button class={`kachel ${an ? 'an' : ''}`} aria-pressed={an} aria-keyshortcuts={e.taste || undefined} disabled={!v && !an} onClick={() => umschalten(e.id)}>
          <Vorschau vorlage={e.vorlage} daten={e.daten} />
          <span class="n">
            {titelVon(e, v)}
            <Taste taste={e.taste} />
          </span>
          <span class="t">{an ? sendeText(e.id) : unterzeile(e, produktion)}</span>
        </button>
        {stiftKnopf(e)}
      </div>
    );
  };
  const schritt = (e: Eintrag) => {
    const v = vorlageVon(produktion, e.vorlage);
    const an = laeuft(e.id);
    const war = produktion.eintraege.indexOf(e) <= stelle;
    return (
      <div class="mitstift" key={e.id}>
        <button class={`schritt ${an ? 'an' : war ? 'war' : ''} ${e === naechster ? 'dran' : ''}`} aria-pressed={an} aria-keyshortcuts={e.taste || undefined} disabled={!v && !an} onClick={() => umschalten(e.id)}>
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
        {stiftKnopf(e)}
      </div>
    );
  };

  const treffer = (sicht === 'ablauf' ? ablauf : produktion.eintraege).filter((e) => passtZurSuche(e, produktion, suche));
  const jederzeit = produktion.eintraege.filter((e) => !e.imAblauf);
  // Ein Spiel geht weiter, auch wenn der Spielstand gerade nicht zu sehen ist, zum Beispiel während einer anderen Grafik.
  const spiele = produktion.eintraege.filter((e) => !laeuft(e.id) && e !== zuAendern && vorlageVon(produktion, e.vorlage)?.felder.some((f) => f.typ === 'spieluhr' || f.typ === 'darts' || f.dabeiNull));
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
        {zuAendern && <Vorab key={zuAendern.id} eintrag={zuAendern} onZu={() => setStift(null)} />}
        <div>
          <h2>Auf Sendung</h2>
          <div class="laeuft">
            {[...zustand.ebenen].reverse().map((e) => (
              <Laufend key={e.instanz} ebene={e} oeffnen={!!stift?.laeuft && stift.id === e.eintrag} onGeoeffnet={() => setStift(null)} />
            ))}
            {zustand.ebenen.length === 0 && <p class="leerhinweis">Gerade ist nichts eingeblendet.</p>}
          </div>
        </div>
        {spiele.map((e) => (
          <div key={e.id} role="group" aria-label="Spiel">
            <h2>{titelVon(e, vorlageVon(produktion, e.vorlage))}</h2>
            <div class="laeuft">
              <div class="lauf spiel">
                <Spielknoepfe eintrag={e} />
              </div>
            </div>
          </div>
        ))}
        {sicht === 'ablauf' && jederzeit.length > 0 && (
          <div>
            <h2>Jederzeit</h2>
            <div class="jederzeit">
              {jederzeit.map((e) => (
                <div class="mitstift" key={e.id}>
                  <button class={`knopf ${laeuft(e.id) ? 'an' : ''}`} aria-pressed={laeuft(e.id)} onClick={() => umschalten(e.id)}>
                    {titelVon(e, vorlageVon(produktion, e.vorlage))}
                    <Taste taste={e.taste} />
                  </button>
                  {stiftKnopf(e)}
                </div>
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
function Laufend({ ebene, oeffnen, onGeoeffnet }: { ebene: EbeneAusgabe; oeffnen: boolean; onGeoeffnet: () => void }) {
  const { produktion, tu, versatz, zeigeLogos, merkeEintrag } = useDienste();
  const vorlage = vorlageVon(produktion, ebene.vorlage);
  const eintrag = produktion.eintraege.find((e) => e.id === ebene.eintrag);
  const [entwurf, setEntwurf] = useState<Felddaten | null>(null);
  const neueUhren = useRef<Record<string, UhrEinstellung>>({});
  const formular = useRef<HTMLFormElement>(null);

  const titel = eintrag ? titelVon({ ...eintrag, daten: ebene.daten }, vorlage) : titelAusDaten(vorlage, ebene.daten) || ebene.name;
  const uhren = vorlage?.felder.filter((f) => f.typ === 'uhr') ?? [];
  const darts = vorlage?.felder.filter((f) => f.typ === 'darts') ?? [];
  const spieluhren = vorlage?.felder.filter((f) => f.typ === 'spieluhr') ?? [];
  const zahlen = vorlage?.felder.filter((f) => f.knoepfe && bedingungGilt(f.wenn, ebene.daten)) ?? [];
  const liste = vorlage?.felder.filter((f) => f.typ === 'liste' && !f.videos).map((f) => String(ebene.daten[f.id] ?? '')).find((id) => produktion.listen.some((l) => l.id === id));

  const oeffne = () => {
    neueUhren.current = {};
    setEntwurf(ebene.daten);
  };
  useLayoutEffect(() => {
    if (!oeffnen) return;
    if (!entwurf) oeffne();
    onGeoeffnet();
  }, [oeffnen]);
  const offen = entwurf !== null;
  // Vor dem ersten Bild, damit der Cursor nicht aus einem Feld springt, in das man schon geklickt hat.
  useLayoutEffect(() => {
    if (offen) ersteEingabe(formular.current);
  }, [offen]);
  const uebernehmen = async (e: Event) => {
    e.preventDefault();
    if (!entwurf || !vorlage) return;
    const daten = Object.fromEntries(vorlage.felder.filter((f) => !istUhrfeld(f)).map((f) => [f.id, entwurf[f.id]!]));
    const ok = await tu(async () => {
      for (const [feld, w] of Object.entries(neueUhren.current)) await senden('/api/uhr', { ebene: ebene.ebene, feld, aktion: 'setzen', ...w });
      if (eintrag) merkeEintrag(await aendern<Eintrag>(`/api/eintraege/${encodeURIComponent(eintrag.id)}`, { daten, aufSendung: true }));
      else await senden('/api/sendung/aktualisieren', { ebene: ebene.ebene, daten: { ...ebene.daten, ...daten } });
    });
    if (ok) setEntwurf(null);
  };
  const stelleUhrImEntwurf = (feld: string, w: UhrEinstellung) => {
    neueUhren.current[feld] = w;
    const alt = entwurf?.[feld];
    if (istSpielwert(alt)) return setEntwurf({ ...entwurf, [feld]: { ...alt, dauer: 'dauer' in w ? w.dauer : alt.dauer } });
    setEntwurf({ ...entwurf, [feld]: 'uhrzeit' in w ? { ...(alt as Uhrwert), modus: 'uhrzeit', uhrzeit: w.uhrzeit } : { ...(alt as Uhrwert), modus: 'dauer', dauer: w.dauer } });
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
          {spotFeld(vorlage) && <WerbeBedienung ebene={ebene} />}
          {uhren.map((f) => (
            <UhrKnoepfe key={f.id} feld={f} daten={ebene.daten} ziel={{ ebene: ebene.ebene }} mitName={uhren.length > 1} />
          ))}
          {spieluhren.map((f) => (
            <SpieluhrKnoepfe key={f.id} feld={f} daten={ebene.daten} ziel={{ ebene: ebene.ebene }} />
          ))}
          {darts.map((f) => (
            <DartsKnoepfe key={f.id} feld={f} daten={ebene.daten} ziel={{ ebene: ebene.ebene }} />
          ))}
          {zahlen.map((f) => (
            <ZahlKnoepfe key={f.id} feld={f} daten={ebene.daten} ziel={{ ebene: ebene.ebene }} />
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

/** Setzt den Cursor in das erste Feld, das zu sehen ist. In einer zugeklappten Gruppe ist keins. */
const ersteEingabe = (formular: HTMLElement | null) => [...(formular?.querySelectorAll<HTMLElement>('input, textarea, select') ?? [])].find((e) => !e.closest('details:not([open])'))?.focus();

/** Eine Grafik ändern, bevor sie auf Sendung geht. */
function Vorab({ eintrag, onZu }: { eintrag: Eintrag; onZu: () => void }) {
  const { produktion, tu } = useDienste();
  const vorlage = vorlageVon(produktion, eintrag.vorlage)!;
  const { daten, sichern, setzeFeld, setzeUhr, feldVerlassen } = useEntwurf(eintrag);
  const kasten = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Nur der Anfang muss zu sehen sein, das Sendebild darüber soll möglichst stehen bleiben.
    kasten.current?.querySelector('header')!.scrollIntoView({ block: 'nearest' });
    kasten.current?.focus({ preventScroll: true });
  }, []);
  const werte = formularwerte(vorlage.felder, daten);
  const ziel = { eintrag: eintrag.id };
  const uhren = vorlage.felder.filter((f) => f.typ === 'uhr');
  const einblenden = async () => {
    if (await sichern()) await tu(() => senden(`${eintragPfad(eintrag.id)}/zeigen`));
  };
  return (
    <section class="vorab" aria-label="Vor dem Einblenden ändern" ref={kasten} tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onZu()}>
      <header>
        <Vorschau vorlage={eintrag.vorlage} daten={werte} />
        <span>
          <span class="n">{titelVon({ ...eintrag, daten: werte }, vorlage)}</span>
          <span class="t">Noch nicht auf Sendung</span>
          <span class="knoepfe">
            <button class="knopf haupt" onClick={() => void einblenden()}>
              Einblenden
            </button>
            <button class="knopf still" onClick={onZu}>
              Fertig
            </button>
          </span>
        </span>
      </header>
      {uhren.map((f) => (
        <UhrKnoepfe key={f.id} feld={f} daten={eintrag.daten} ziel={ziel} mitName={uhren.length > 1} />
      ))}
      <Spielknoepfe eintrag={eintrag} />
      <div class="innen" onFocusOut={() => void feldVerlassen()}>
        <Felder vorlage={vorlage} daten={daten} kennung="vorab" onFeld={setzeFeld} onUhr={setzeUhr} />
      </div>
    </section>
  );
}

/** Spieluhr und Punkte einer Grafik, die gerade nicht auf Sendung ist. */
function Spielknoepfe({ eintrag }: { eintrag: Eintrag }) {
  const { produktion } = useDienste();
  const felder = vorlageVon(produktion, eintrag.vorlage)?.felder ?? [];
  const ziel = { eintrag: eintrag.id };
  return (
    <>
      {felder.filter((f) => f.typ === 'spieluhr').map((f) => (
        <SpieluhrKnoepfe key={f.id} feld={f} daten={eintrag.daten} ziel={ziel} />
      ))}
      {felder.filter((f) => f.typ === 'darts').map((f) => (
        <DartsKnoepfe key={f.id} feld={f} daten={eintrag.daten} ziel={ziel} />
      ))}
      {felder.filter((f) => f.knoepfe && bedingungGilt(f.wenn, eintrag.daten)).map((f) => (
        <ZahlKnoepfe key={f.id} feld={f} daten={eintrag.daten} ziel={ziel} />
      ))}
    </>
  );
}

/** Schnellknöpfe für eine Zahl, zum Beispiel Tore oder den nächsten Programmpunkt. */
function ZahlKnoepfe({ feld, daten, ziel }: { feld: Feld; daten: Felddaten; ziel: Ziel }) {
  const { tu } = useDienste();
  const wert = Number(daten[feld.id] ?? feld.beispiel);
  const zaehle = (plus: number) => void tu(() => senden('/api/zahl', { ...ziel, feld: feld.id, plus }));
  const schritt = feld.schritt ?? 1;
  // Kurze Knöpfe wie „−1“ und „+1“ passen zu zweit nebeneinander: links das eine Team, rechts das andere.
  const kurz = `${feld.knoepfe!.minus}${feld.knoepfe!.plus}`.length <= 6;
  return (
    <div class={`schnell zahl ${kurz ? 'halb' : ''}`}>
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

/** Countdown per Knopfdruck ändern. Jeder Druck wirkt sofort, bei einer laufenden Grafik auch auf Sendung. */
function UhrKnoepfe({ feld, daten, ziel, mitName }: { feld: Feld; daten: Felddaten; ziel: Ziel; mitName: boolean }) {
  const { tu, versatz } = useDienste();
  const jetzt = useJetzt(versatz);
  const uhr = (typeof daten[feld.id] === 'object' ? daten[feld.id] : feld.beispiel) as Uhrwert;
  const befehl = (b: Record<string, unknown>) => void tu(() => senden('/api/uhr', { ...ziel, feld: feld.id, ...b }));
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
