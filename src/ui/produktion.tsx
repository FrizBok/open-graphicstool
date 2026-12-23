// Dialog "Produktion und Ausgabe": links die Themen mit ihrem Stand, rechts immer nur ein Thema.
// Ein neuer Ausgabeweg bekommt eine eigene Seite: Name in SEITEN, Stand in `stand`, Inhalt in `inhalt`.

import type { ComponentChildren } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { AUFLOESUNGEN, MAX_SEITE, MIN_SEITE, STANDARD_AUFLOESUNG, type Adresse, type ArtInfo, type Aufloesung, type AusgabenStand, type Info, type NotfallStand, type Produktion, type ProduktionKurz, type SpeicherortStand, type TonStand, type UpdateStand, type ZugriffEinstellung } from '../kern/typen.ts';
import { Bildschirme, Ndi, Sdi } from './ausgabewege.tsx';
import { Dialog } from './dialoge.tsx';
import type { Frage } from './dienste.ts';
import { aufloesungText, tonText } from './helfer.ts';
import { Ton } from './maz.tsx';
import { NotfallSeite, notfallStand } from './notfall.tsx';
import { OrtWahl, OrtZeile, SpeicherortSeite, waehleOrdner } from './speicherort.tsx';
import { updateStand, UpdatesSeite } from './updates.tsx';
import { aendern, holen } from './verbindung.ts';
import { MODI, QrCode, ZugriffWahl } from './zugang.tsx';

const SEITEN = {
  produktion: 'Produktion',
  obs: 'OBS und vMix',
  bildschirme: 'Bildschirme (HDMI)',
  sdi: 'SDI (DeckLink)',
  ndi: 'NDI',
  ton: 'Ton',
  geraete: 'Andere Geräte',
  companion: 'Stream Deck',
  speicherort: 'Speicherort',
  notfall: 'Notfall-PC',
  updates: 'Updates',
};
export type Seite = keyof typeof SEITEN;
const GRUPPEN: { titel?: string; seiten: Seite[] }[] = [{ seiten: ['produktion'] }, { titel: 'Ausgabe', seiten: ['obs', 'bildschirme', 'sdi', 'ndi', 'ton'] }, { titel: 'Bedienung', seiten: ['geraete', 'companion'] }, { titel: 'Programm', seiten: ['speicherort', 'notfall', 'updates'] }];

/** Womit eine neue Produktion anfängt. Sportarten stehen hinter einer gemeinsamen Zeile „Sport“. */
function ArtWahl({ arten, art, onArt }: { arten: ArtInfo[]; art: string; onArt: (id: string) => void }) {
  const zeilen = arten.filter((a, i) => !a.gruppe || arten.findIndex((b) => b.gruppe === a.gruppe) === i);
  const gewaehlt = arten.find((a) => a.id === art);
  return (
    <fieldset class="arten">
      <legend>Was für eine Veranstaltung?</legend>
      {zeilen.map((z) => {
        const an = z.gruppe ? gewaehlt?.gruppe === z.gruppe : z.id === art;
        const auswahl = z.gruppe ? arten.filter((a) => a.gruppe === z.gruppe) : [];
        const [titel, text] = z.gruppe ? [z.gruppe, gewaehlt?.text] : [z.name, z.text];
        return (
          <div key={z.id} class={an ? 'an' : ''}>
            <label>
              <input type="radio" name="art" checked={an} onChange={() => onArt(z.id)} />
              <span>
                <b>{titel}</b>
                {an && <small>{text}</small>}
              </span>
            </label>
            {an && z.gruppe && (
              <select aria-label="Sportart" value={art} onChange={(e) => onArt(e.currentTarget.value)}>
                {auswahl.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

function ProduktionFormular({ start, knopf, arten = [], ort, tu, onFertig, onAbbruch }: { start: { name: string; aufloesung: Aufloesung }; knopf: string; arten?: ArtInfo[]; ort?: SpeicherortStand | null; tu: (fn: () => Promise<unknown>) => Promise<boolean>; onFertig: (name: string, aufloesung: Aufloesung, art?: string, ordner?: string | null) => Promise<unknown>; onAbbruch?: () => void }) {
  const [gewaehlteArt, setArt] = useState('');
  const art = gewaehlteArt || arten[0]?.id;
  const [name, setName] = useState(start.name);
  const vorgabe = AUFLOESUNGEN.findIndex((x) => x.aufloesung.breite === start.aufloesung.breite && x.aufloesung.hoehe === start.aufloesung.hoehe);
  const [wahl, setWahl] = useState(vorgabe >= 0 ? String(vorgabe) : 'eigen');
  const [breite, setBreite] = useState(String(start.aufloesung.breite));
  const [hoehe, setHoehe] = useState(String(start.aufloesung.hoehe));
  const [ordner, setOrdner] = useState<string | null>(null);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const feld = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => feld.current?.focus(), []);
  const aufloesung: Aufloesung = wahl === 'eigen' ? { breite: Number(breite), hoehe: Number(hoehe) } : AUFLOESUNGEN[Number(wahl)]!.aufloesung;

  const absenden = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return setFehler('Bitte einen Namen eingeben.');
    for (const x of [aufloesung.breite, aufloesung.hoehe]) {
      if (!Number.isInteger(x) || x < MIN_SEITE || x > MAX_SEITE) return setFehler(`Breite und Höhe müssen ganze Zahlen zwischen ${MIN_SEITE} und ${MAX_SEITE} sein.`);
    }
    setFehler('');
    setLaeuft(true);
    try {
      await onFertig(name.trim(), aufloesung, art, ordner);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : String(err));
    } finally {
      setLaeuft(false);
    }
  };
  return (
    <form class="innen" onSubmit={(e) => void absenden(e)}>
      <div class="feld">
        <label for="prod-name">Name der Produktion</label>
        <input ref={feld} autoFocus id="prod-name" type="text" value={name} maxLength={100} onInput={(e) => setName(e.currentTarget.value)} />
      </div>
      {art && <ArtWahl arten={arten} art={art} onArt={setArt} />}
      <div class="feld">
        <label for="prod-aufl">Auflösung</label>
        <select id="prod-aufl" value={wahl} onChange={(e) => setWahl(e.currentTarget.value)}>
          {AUFLOESUNGEN.map((a, i) => (
            <option key={i} value={String(i)}>
              {a.name} ({aufloesungText(a.aufloesung)})
            </option>
          ))}
          <option value="eigen">Eigenes Maß, zum Beispiel Hochformat</option>
        </select>
      </div>
      {wahl === 'eigen' && (
        <div class="nebeneinander">
          <div class="feld">
            <label for="prod-b">Breite in Pixeln</label>
            <input id="prod-b" type="number" min={MIN_SEITE} max={MAX_SEITE} value={breite} onInput={(e) => setBreite(e.currentTarget.value)} />
          </div>
          <div class="feld">
            <label for="prod-h">Höhe in Pixeln</label>
            <input id="prod-h" type="number" min={MIN_SEITE} max={MAX_SEITE} value={hoehe} onInput={(e) => setHoehe(e.currentTarget.value)} />
          </div>
        </div>
      )}
      {ort && <OrtWahl standard={ort} ordner={ordner} onOrdner={setOrdner} tu={tu} />}
      {fehler && <p role="alert">{fehler}</p>}
      <div class="nebeneinander">
        <button class="knopf haupt" disabled={laeuft}>
          {knopf}
        </button>
        {onAbbruch && (
          <button type="button" class="knopf still" onClick={onAbbruch}>
            Abbrechen
          </button>
        )}
      </div>
    </form>
  );
}

/** Archivieren, Zurückholen, Verschieben und Löschen einer Produktion. */
interface Verwalten {
  onArchiv: (p: ProduktionKurz, archiviert: boolean) => void;
  onLoeschen: (p: ProduktionKurz) => void;
  /** Fehlt, wo sich kein Ordner wählen lässt, zum Beispiel am Handy. */
  onVerschieben?: (p: ProduktionKurz) => void;
}

/** „⋯“ mit allem, was man selten braucht. Schließt bei jedem Klick und mit Esc. */
function Mehr({ zu, children }: { zu: string; children: ComponentChildren }) {
  const id = useId();
  const knopf = useRef<HTMLButtonElement>(null);
  const menue = useRef<HTMLDivElement>(null);
  const stelle = useRef(0);
  // Das Menü liegt über allem und wird deshalb am Fenster ausgerichtet: unter dem Knopf, bei wenig Platz darüber.
  const richteAus = () => {
    const k = knopf.current!.getBoundingClientRect();
    stelle.current = k.top;
    const oben = k.bottom + 200 > innerHeight;
    Object.assign(menue.current!.style, { right: `${document.documentElement.clientWidth - k.right}px`, top: oben ? 'auto' : `${k.bottom + 4}px`, bottom: oben ? `${innerHeight - k.top + 4}px` : 'auto' });
  };
  useEffect(() => {
    // Beim Scrollen bliebe es sonst stehen. Die Meldung vom Scrollen kurz vor dem Klick kommt manchmal erst danach an, dann sitzt es schon richtig.
    const zuklappen = (e: Event) => menue.current?.matches(':popover-open') && (e.type === 'resize' || Math.abs(knopf.current!.getBoundingClientRect().top - stelle.current) > 1) && menue.current.hidePopover();
    addEventListener('scroll', zuklappen, true);
    addEventListener('resize', zuklappen);
    return () => {
      removeEventListener('scroll', zuklappen, true);
      removeEventListener('resize', zuklappen);
    };
  }, []);
  return (
    <>
      <button type="button" ref={knopf} class="knopf mehr" aria-label={`Mehr zu ${zu}`} title="Mehr" popovertarget={id}>
        ⋯
      </button>
      <div id={id} ref={menue} class="mehrmenue" popover="auto" onBeforeToggle={(e) => e.newState === 'open' && richteAus()} onClick={() => menue.current!.hidePopover()}>
        {children}
      </div>
    </>
  );
}

/** Alle Produktionen außer der offenen, das Archiv darunter zugeklappt. */
function Produktionsliste({ produktionen, onWahl, onArchiv, onLoeschen, onVerschieben }: { produktionen: ProduktionKurz[]; onWahl: (id: string) => void } & Verwalten) {
  const archiv = produktionen.filter((p) => p.archiviert);
  const mehr = (p: ProduktionKurz) =>
    p.fehlt ? (
      <Mehr zu={p.name}>
        <button aria-label={`${p.name} aus der Liste nehmen`} onClick={() => onLoeschen(p)}>
          Aus der Liste nehmen
        </button>
      </Mehr>
    ) : (
      <Mehr zu={p.name}>
        <button aria-label={`${p.name} ${p.archiviert ? 'zurückholen' : 'archivieren'}`} onClick={() => onArchiv(p, !p.archiviert)}>
          {p.archiviert ? 'Zurückholen' : 'Archivieren'}
        </button>
        {onVerschieben && (
          <button aria-label={`${p.name} verschieben`} onClick={() => onVerschieben(p)}>
            Verschieben …
          </button>
        )}
        <button aria-label={`${p.name} löschen`} onClick={() => onLoeschen(p)}>
          Löschen
        </button>
      </Mehr>
    );
  return (
    <>
      <ul class="prodliste">
        {produktionen
          .filter((p) => !p.archiviert)
          .map((p) => (
            <li key={p.id}>
              {p.fehlt ? (
                <div class="n leise">
                  {p.name}
                  <OrtZeile ordner={p.ordner!} fehlt />
                </div>
              ) : (
                <button class="n" aria-label={`${p.name} öffnen`} title="Öffnen" onClick={() => onWahl(p.id)}>
                  {p.name}
                </button>
              )}
              {mehr(p)}
            </li>
          ))}
      </ul>
      {archiv.length > 0 && (
        <details class="archiv">
          <summary>Archiv ({archiv.length})</summary>
          <ul class="prodliste">
            {archiv.map((p) => (
              <li key={p.id}>
                <span class="n leise">{p.name}</span>
                {mehr(p)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function AdresseZeile({ name, url, onKopieren, children }: { name: string; url: string; onKopieren: (url: string) => void; children?: ComponentChildren }) {
  return (
    <div class="adresse">
      <span class="leise">{name}</span>
      <div>
        <span>{url}</span>
        {children}
        <button class="knopf" onClick={() => onKopieren(url)}>
          Kopieren
        </button>
      </div>
    </div>
  );
}

/** Adressen für andere Geräte, dazu immer ein QR-Code. Hat der PC mehrere Netzwerke, lässt er sich umschalten. */
function MitQrCode({ adressen, onKopieren }: { adressen: Adresse[]; onKopieren: (url: string) => void }) {
  const [wahl, setWahl] = useState('');
  const gezeigt = adressen.find((a) => a.url === wahl) ?? adressen[0]!;
  return (
    <div class="mitqr">
      <QrCode text={gezeigt.url} />
      <div class="innen">
        <p>Mit der Handykamera scannen oder die Adresse im Browser öffnen. Das Gerät muss im selben Netzwerk sein.</p>
        {adressen.map((a) => (
          <AdresseZeile key={a.url} name={a.name} url={a.url} onKopieren={onKopieren}>
            {adressen.length > 1 && (
              <button class="knopf still" aria-pressed={a === gezeigt} onClick={() => setWahl(a.url)}>
                QR-Code
              </button>
            )}
          </AdresseZeile>
        ))}
      </div>
    </div>
  );
}

/** Kurzer Stand eines Themas in der Navigation. `an` = läuft gerade, der Text steht dann heller. */
type Stand = { text: string; an?: boolean };

function bildschirmStand({ bildschirme }: AusgabenStand): Stand {
  const benutzt = bildschirme.filter((b) => b.art);
  const fehlt = benutzt.find((b) => !b.angeschlossen);
  if (fehlt) return { text: `${fehlt.name} fehlt`, an: true };
  if (!benutzt.length) return { text: 'Keine Ausgabe' };
  return { text: benutzt.length === 1 ? benutzt[0]!.name : `Ausgabe auf ${benutzt.length} Bildschirmen`, an: true };
}

function ndiStand({ ndi }: AusgabenStand): Stand {
  if (!ndi.installiert) return { text: 'Nicht installiert' };
  if (!ndi.an) return { text: 'Aus' };
  return { text: ndi.fehler ? 'Läuft nicht' : 'Sendet', an: true };
}

function sdiStand({ sdi }: AusgabenStand): Stand {
  if (sdi.geraet) return { text: sdi.fehler ? 'Läuft nicht' : sdi.laeuft ? 'Sendet' : 'Startet', an: true };
  if (sdi.installiert === null) return { text: 'Sucht Karten' };
  return { text: sdi.geraete.length ? 'Aus' : 'Keine Karte' };
}

export function ProduktionDialog({
  seite,
  onSeite,
  produktion,
  produktionen,
  info,
  ausgaben,
  ton,
  updates,
  notfall,
  versatz,
  aufSendung,
  fragen,
  onWahl,
  onAnlegen,
  onAendern,
  onNeuEinlesen,
  onArchiv,
  onLoeschen,
  onVerschieben,
  onOrte,
  zieht,
  onOrdner,
  onKopieren,
  onZu,
  tu,
}: {
  seite: Seite;
  onSeite: (s: Seite) => void;
  produktion: Produktion | null;
  produktionen: ProduktionKurz[];
  info: Info | null;
  ausgaben: AusgabenStand | null;
  ton: TonStand;
  /** null auf anderen Geräten und im reinen Server. */
  updates: UpdateStand | null;
  notfall: NotfallStand | null;
  versatz: number;
  aufSendung: boolean;
  fragen: (f: Frage) => Promise<boolean>;
  onWahl: (id: string) => Promise<void>;
  onAnlegen: (name: string, aufloesung: Aufloesung, art?: string, ordner?: string | null) => Promise<unknown>;
  /** `ordner` null = in den Standardordner. */
  onVerschieben: (p: ProduktionKurz, ordner: string | null) => void;
  /** Der Standardordner ist ein anderer, die Liste braucht neue Angaben. */
  onOrte: () => void;
  /** Name der Produktion, die gerade verschoben wird. */
  zieht: string | null;
  onAendern: (name: string, aufloesung: Aufloesung) => Promise<unknown>;
  onNeuEinlesen: () => void;
  onOrdner: () => void;
  onKopieren: (url: string) => void;
  onZu: () => void;
  tu: (fn: () => Promise<unknown>) => Promise<boolean>;
} & Omit<Verwalten, 'onVerschieben'>) {
  const [neu, setNeu] = useState(false);
  const [aendert, setAendert] = useState(false);
  const [zugriff, setZugriff] = useState<ZugriffEinstellung | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const amGrafikPc = !!info?.amGrafikPc;
  // Ein Notfall-PC bekommt seine Produktionen vom Haupt-PC. Einrichten lässt er sich auch ohne eine eigene.
  const reserve = notfall?.rolle === 'reserve';
  const anlegen = !reserve && seite !== 'notfall' && (neu || !produktion);
  useEffect(() => {
    if (!anlegen && !zieht) dialog.current?.showModal();
  }, [anlegen, zieht]);
  // Wer bedienen darf, zeigt und ändert nur der Grafik-PC selbst.
  useEffect(() => {
    if (amGrafikPc) void tu(async () => setZugriff(await holen<ZugriffEinstellung>('/api/zugriff')));
  }, [amGrafikPc]);

  const kannWaehlen = amGrafikPc && !!info?.ordnerWaehlen;
  const [ort, setOrt] = useState<SpeicherortStand | null>(null);
  // Mit der Liste neu, denn nach einem Umzug oder beim Anstecken eines Laufwerks ändert sich auch das.
  useEffect(() => {
    if (kannWaehlen) void tu(async () => setOrt(await holen<SpeicherortStand>('/api/speicherort')));
  }, [kannWaehlen, produktionen]);
  const frageOrt = kannWaehlen
    ? (p: ProduktionKurz) =>
        void tu(async () => {
          const o = await waehleOrdner();
          if (o) onVerschieben(p, o);
        })
    : undefined;

  const [arten, setArten] = useState<ArtInfo[]>();
  useEffect(() => {
    // Ohne Auswahl entsteht die Produktion mit den Beispielvorlagen.
    if (anlegen && !arten) void holen<ArtInfo[]>('/api/arten').then(setArten, () => setArten([]));
  }, [anlegen, arten]);

  const andere = produktionen.filter((p) => p.id !== produktion?.id);
  const liste = <Produktionsliste produktionen={andere} onWahl={(id) => void onWahl(id)} onArchiv={onArchiv} onLoeschen={onLoeschen} onVerschieben={frageOrt} />;

  if (zieht) {
    return (
      <Dialog titel={`„${zieht}“ wird verschoben`} schmal onZu={onZu}>
        <p role="status">Bei vielen Videos dauert das ein paar Minuten. Lass das Programm so lange offen und das Laufwerk angeschlossen.</p>
      </Dialog>
    );
  }

  if (anlegen) {
    return (
      <Dialog titel="Neue Produktion" zu="Abbrechen" schmal onZu={produktion ? () => setNeu(false) : onZu}>
        <p class="leise">Eine Produktion ist ein eigener Satz aus Grafiken, Logos und Vorlagen für eine Veranstaltung. Du kannst später alles ändern, löschen und ergänzen.</p>
        <ProduktionFormular knopf="Anlegen" arten={arten} ort={ort} tu={tu} start={{ name: '', aufloesung: produktion?.aufloesung ?? STANDARD_AUFLOESUNG }} onFertig={onAnlegen} />
        {/* Ohne offene Produktion gibt es keine andere Stelle, an der sich eine vorhandene öffnen lässt. */}
        {!produktion && andere.length > 0 && (
          <section class="vorhanden">
            <h3 class="gruppe">Vorhandene Produktionen</h3>
            {liste}
          </section>
        )}
      </Dialog>
    );
  }

  const netz = info?.bedienung.slice(1) ?? [];
  // null = dieses Thema gibt es hier nicht, zum Beispiel Bildschirme im reinen Server.
  const stand: Record<Seite, Stand | null> = {
    produktion: produktion && !reserve ? { text: produktion.name } : null,
    obs: info && produktion && { text: 'Adresse für die Browser-Quelle' },
    bildschirme: ausgaben && produktion && bildschirmStand(ausgaben),
    sdi: ausgaben && sdiStand(ausgaben),
    ndi: ausgaben && ndiStand(ausgaben),
    ton: ton.fehler ? { text: 'Gerät fehlt', an: true } : { text: tonText(ton) || 'Aus', an: !!tonText(ton) },
    geraete: netz.length && !reserve ? { text: zugriff ? `Zugriff: ${MODI.find((m) => m.modus === zugriff.modus)!.name}` : 'Handy, Tablet, zweiter PC' } : null,
    companion: info?.companionModul ? { text: 'Modul für Companion' } : null,
    speicherort: ort && { text: ort.erreichbar ? ort.standard.split(/[\\/]/).filter(Boolean).at(-1) ?? ort.standard : 'Nicht erreichbar', an: !ort.erreichbar },
    notfall: notfall && notfallStand(notfall),
    updates: updates && updateStand(updates),
  };
  const offen: Seite = stand[seite] ? seite : stand.produktion ? 'produktion' : 'notfall';

  const inhalt: Record<Seite, () => ComponentChildren> = {
    produktion: () => (
      <>
        {aendert ? (
          <ProduktionFormular
            key={produktion!.id}
            knopf="Speichern"
            tu={tu}
            start={{ name: produktion!.name, aufloesung: produktion!.aufloesung }}
            onFertig={async (name, aufloesung) => {
              await onAendern(name, aufloesung);
              setAendert(false);
            }}
            onAbbruch={() => setAendert(false)}
          />
        ) : (
          <>
            <p class="leise">Auflösung {aufloesungText(produktion!.aufloesung)}</p>
            {produktion!.ordner && <OrtZeile ordner={produktion!.ordner} />}
            <div class="knopfreihe">
              <button class="knopf" onClick={() => setAendert(true)}>
                Name und Auflösung ändern
              </button>
              <Mehr zu={produktion!.name}>
                <a title="Zum Sichern oder für einen anderen PC. Dort über „Importieren“ einlesen." href={`/api/produktionen/${encodeURIComponent(produktion!.id)}/export`} download>
                  Als ZIP sichern
                </a>
                {info?.ordnerOeffnen && amGrafikPc && <button onClick={onOrdner}>Ordner öffnen</button>}
                <button title="Nach Änderungen an Dateien im Ordner der Produktion" onClick={onNeuEinlesen}>
                  Vorlagen neu einlesen
                </button>
                {frageOrt && (
                  <button aria-label={`${produktion!.name} verschieben`} disabled={aufSendung} onClick={() => frageOrt(produktion!)}>
                    Verschieben …
                  </button>
                )}
                <button aria-label={`${produktion!.name} archivieren`} disabled={aufSendung} onClick={() => onArchiv(produktion!, true)}>
                  Archivieren
                </button>
                <button aria-label={`${produktion!.name} löschen`} disabled={aufSendung} onClick={() => onLoeschen(produktion!)}>
                  Löschen
                </button>
                {aufSendung && <p class="leise klein">{frageOrt ? 'Verschieben, Archivieren' : 'Archivieren'} und Löschen gehen erst, wenn nichts mehr auf Sendung ist.</p>}
              </Mehr>
            </div>
          </>
        )}
        <section>
          <header>
            <h3 class="gruppe">Andere Produktionen</h3>
            <button class="knopf" onClick={() => setNeu(true)}>
              Neue Produktion
            </button>
          </header>
          {andere.length ? (
            liste
          ) : (
            <p class="leise">Für jede Veranstaltung kannst du eine eigene Produktion anlegen.</p>
          )}
        </section>
      </>
    ),
    obs: () => (
      <>
        <ol class="schritte">
          <li>In OBS eine Quelle vom Typ „Browser“ hinzufügen, in vMix einen „Web Browser“ als Input.</li>
          <li>
            Die passende Adresse eintragen:
            {info!.ausgabe.map((a, i) => (
              <AdresseZeile key={a.url} name={i === 0 ? 'OBS oder vMix läuft auf dem Grafik-PC' : `Auf einem anderen PC ${a.name.replace(/^Im /, 'im ')}`} url={a.url} onKopieren={onKopieren} />
            ))}
          </li>
          <li>
            Breite <b>{produktion!.aufloesung.breite}</b> und Höhe <b>{produktion!.aufloesung.hoehe}</b> einstellen.
          </li>
        </ol>
        {notfall?.partner && <p class="leise">Diese Quelle reicht auch für den Notfall-PC. Übernimmt er, wechselt sie von selbst zu ihm.</p>}
        <p class="leise klein">
          Mit <code>?ebene=2</code> am Ende der Adresse kommt nur Ebene 2 an.
        </p>
        <div class="knopfreihe">
          <a class="knopf" href="/ausgabe" target="_blank" rel="noopener">
            Ausgabe in eigenem Fenster ansehen
          </a>
        </div>
      </>
    ),
    bildschirme: () => <Bildschirme bildschirme={ausgaben!.bildschirme} aufloesung={produktion!.aufloesung} tu={tu} fragen={fragen} />,
    sdi: () => <Sdi sdi={ausgaben!.sdi} tu={tu} />,
    ndi: () => <Ndi ndi={ausgaben!.ndi} tu={tu} />,
    ton: () => <Ton ton={ton} tu={tu} />,
    geraete: () => (
      <>
        {zugriff && <ZugriffWahl stand={zugriff} onSetze={(roh) => void tu(async () => setZugriff(await aendern<ZugriffEinstellung>('/api/zugriff', roh)))} />}
        {zugriff?.modus !== 'aus' && <MitQrCode adressen={netz} onKopieren={onKopieren} />}
      </>
    ),
    companion: () => (
      <>
        <p class="leise">Mit Bitfocus Companion ab Version 5.0 steuerst du die Grafiken vom Stream Deck.</p>
        <ol class="schritte">
          <li>
            Das Modul herunterladen.
            <div class="knopfreihe">
              <a class="knopf" href={info!.companionModul!} download="Offline-Grafiktool-Companion-Modul.tgz">
                Modul herunterladen
              </a>
            </div>
          </li>
          <li>In Companion unter „Modules“ mit „Import module package“ einlesen.</li>
          <li>Unter „Connections“ eine Verbindung zum Offline-Grafiktool anlegen.</li>
        </ol>
        <p class="leise">Neue Grafiken und Funktionen erscheinen dort danach von selbst.</p>
      </>
    ),
    speicherort: () => <SpeicherortSeite stand={ort!} produktionen={produktionen} onStand={(s) => (setOrt(s), onOrte())} onVerschieben={onVerschieben} tu={tu} />,
    notfall: () => <NotfallSeite notfall={notfall!} info={info} versatz={versatz} tu={tu} fragen={fragen} adresse={(name, text) => <AdresseZeile key={text} name={name} url={text} onKopieren={onKopieren} />} />,
    updates: () => <UpdatesSeite updates={updates!} aufSendung={aufSendung} tu={tu} fragen={fragen} />,
  };

  return (
    <dialog ref={dialog} class="themen" aria-label="Produktion und Ausgabe" onCancel={(e) => (e.preventDefault(), onZu())}>
      <nav aria-label="Themen">
        {GRUPPEN.map((g) => (
          <div key={g.seiten[0]}>
            {g.titel && <h2>{g.titel}</h2>}
            {g.seiten.map(
              (s) =>
                stand[s] && (
                  <button key={s} aria-current={s === offen ? 'page' : undefined} onClick={() => (setAendert(false), onSeite(s))}>
                    <span class="n">{SEITEN[s]}</span>
                    <span class={stand[s].an ? 't an' : 't'}>{stand[s].text}</span>
                  </button>
                ),
            )}
          </div>
        ))}
        {info && <p class="leise klein">Version {info.version}</p>}
      </nav>
      <section class="thema">
        <header>
          <h2>{offen === 'produktion' ? produktion!.name : SEITEN[offen]}</h2>
          <button class="knopf still" onClick={onZu}>
            Schließen
          </button>
        </header>
        <div class="innen" key={offen}>
          {inhalt[offen]()}
        </div>
      </section>
    </dialog>
  );
}
