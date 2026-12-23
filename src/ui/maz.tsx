// MAZen in der Bedienoberfläche: Video auswählen und ansehen, in "Live" bedienen, Tonausgang wählen.

import { useEffect, useRef, useState } from 'preact/hooks';
import { istSchleife, mazPosition } from '../kern/maz.ts';
import { Messer, type Werte } from '../ausgabe/messer.ts';
import type { EbeneAusgabe, Eintrag, Felddaten, TonGeraet, TonStand } from '../kern/typen.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { aufloesungText, dauerText, groesseText, laengeText, tonKommtAn, tonText, videoVon } from './helfer.ts';
import { aendern, holen, loeschen, senden } from './verbindung.ts';

export const MAZ_ARTEN = '.mp4,.m4v,.mov,.webm';
const prozent = (anteil: number) => `${Math.floor(anteil * 100)} %`;

// ----- Vorbereiten -----

let messer: Messer | null = null;

/** Das Video in groß, zum Ansehen und Anhören an diesem Bedienplatz. */
export function MazVorschau({ daten }: { daten: Felddaten }) {
  const { produktion } = useDienste();
  const { breite, hoehe } = produktion.aufloesung;
  const video = produktion.videos.find((v) => v.pfad === daten.video);
  const film = useRef<HTMLVideoElement>(null);
  const laut = useRef(1);
  laut.current = Number(daten.lautstaerke ?? 100) / 100;
  /** So laut, wie die MAZ mit der eingestellten Lautstärke auf Sendung wäre, auch wenn sie hier stumm ist. */
  const messe = (neu: Empfang) => {
    messer ??= new Messer();
    const t = setInterval(() => {
      if (film.current && !film.current.paused) neu(messer!.spitzen(film.current).map((w) => w * laut.current) as Werte);
    }, 100);
    return () => clearInterval(t);
  };
  return (
    <>
      <span class="bild film" style={{ aspectRatio: `${breite} / ${hoehe}`, '--verhaeltnis': String(breite / hoehe) }}>
        {video && !video.fehler ? (
          <video key={video.pfad} ref={film} controls muted preload="metadata" src={`/p/${encodeURIComponent(produktion.id)}/medien/${video.pfad.split('/').map(encodeURIComponent).join('/')}#t=0.5`} />
        ) : (
          <span class="bild-fehler">{!daten.video ? 'Wähle rechts ein Video aus oder lade eines hoch.' : video ? 'Nicht abspielbar' : 'Die Datei fehlt.'}</span>
        )}
      </span>
      {video?.ton && !video.fehler && Messer.moeglich && <Tonmeter key={`${video.pfad} ${laut.current}`} quelle={messe} leer="Zum Messen abspielen" />}
    </>
  );
}

export function VideoFeld({ id, wert, onChange }: { id: string; wert: string; onChange: (w: string) => void }) {
  const { produktion, zustand, videoHochladen, fragen, tu } = useDienste();
  const datei = useRef<HTMLInputElement>(null);
  const [anteil, setAnteil] = useState<number | null>(null);
  const video = produktion.videos.find((v) => v.pfad === wert);

  const hochladen = async (d: File | undefined) => {
    if (!d) return;
    setAnteil(0);
    await tu(async () => onChange(await videoHochladen(d, setAnteil)));
    setAnteil(null);
  };
  const benutzt = produktion.eintraege.filter((e) => videoVon(produktion, e) === video).length;
  const loesche = async () => {
    if (!video) return;
    const andere = benutzt > 1 ? ` Es steckt auch in ${benutzt - 1 === 1 ? 'einer weiteren MAZ' : `${benutzt - 1} weiteren MAZen`}.` : '';
    if (!(await fragen({ titel: 'Video löschen?', text: `„${video.pfad.split('/').at(-1)}“ wird aus der Produktion gelöscht. Deine Originaldatei bleibt erhalten.${andere}`, ja: 'Löschen' }))) return;
    if (await tu(() => loeschen(`/api/produktionen/${encodeURIComponent(produktion.id)}/videos?pfad=${encodeURIComponent(video.pfad)}`))) onChange('');
  };
  const laeuft = zustand.ebenen.some((e) => e.maz && e.daten.video === wert);
  return (
    <div class="innen eng">
      <div class="nebeneinander">
        <select id={id} value={wert} disabled={anteil !== null} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="">Bitte wählen</option>
          {wert && !video && <option value={wert}>{wert.split('/').at(-1)} (Datei fehlt)</option>}
          {produktion.videos.map((v) => (
            <option key={v.pfad} value={v.pfad}>
              {v.pfad.replace(/^videos\//, '')}
            </option>
          ))}
        </select>
        <button type="button" class="knopf" disabled={anteil !== null} onClick={() => datei.current?.click()}>
          {anteil === null ? 'Hochladen' : prozent(anteil)}
        </button>
        <input
          ref={datei}
          type="file"
          accept={MAZ_ARTEN}
          hidden
          onChange={(e) => {
            const [d] = e.currentTarget.files ?? [];
            e.currentTarget.value = '';
            void hochladen(d);
          }}
        />
      </div>
      {video && !video.fehler && (
        <p class="leise klein">
          {[laengeText(video.dauer), aufloesungText(video), video.ton ? 'mit Ton' : 'ohne Ton', groesseText(video.groesse)].join(', ')}
          {!laeuft && (
            <>
              {'. '}
              <button type="button" class="textknopf" onClick={() => void loesche()}>
                Video löschen
              </button>
            </>
          )}
        </p>
      )}
      {video && (video.fehler || video.hinweis) && <p role="alert">{video.fehler || video.hinweis}</p>}
      {!video && !produktion.videos.length && <p class="leise klein">MP4, MOV oder WebM, beliebig lang.</p>}
    </div>
  );
}

// ----- Live -----

/** Restzeit der laufenden MAZ, für Kacheln und Ablauf. */
export function MazRest({ ebene }: { ebene: EbeneAusgabe }) {
  const { versatz } = useDienste();
  const jetzt = useJetzt(versatz);
  if (!ebene.maz) return null;
  return <>{dauerText((ebene.maz.dauer - mazPosition(ebene.maz, istSchleife(ebene.daten), jetzt)) / 1000)}</>;
}

/** Nach dem Ziehen soll die Leertaste wieder „Weiter“ auslösen. */
const loslassen = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur();

/** Schickt beim Ziehen eines Reglers höchstens zehn Werte pro Sekunde und den letzten sicher. */
function useGebremst(fn: (wert: number) => void) {
  const stand = useRef<{ timer?: ReturnType<typeof setTimeout>; wert?: number }>({});
  const neueste = useRef(fn);
  neueste.current = fn;
  return (wert: number) => {
    const s = stand.current;
    s.wert = wert;
    s.timer ??= setTimeout(() => {
      s.timer = undefined;
      neueste.current(s.wert!);
    }, 100);
  };
}

export function MazBedienung({ ebene, eintrag }: { ebene: EbeneAusgabe; eintrag: Eintrag | undefined }) {
  const { produktion, zustand, ausgaben, tu, versatz, zeigeTon } = useDienste();
  const gewaehlt = tonText(zustand.ton);
  const hier = tonKommtAn(zustand, ausgaben);
  const jetzt = useJetzt(versatz);
  const [zieht, setZieht] = useState<number | null>(null);
  const [regler, setRegler] = useState<number | null>(null);
  const maz = ebene.maz!;
  const schleife = istSchleife(ebene.daten);
  const stelle = zieht ?? mazPosition(maz, schleife, jetzt) / 1000;
  const dauer = maz.dauer / 1000;
  const befehl = (aktion: string, mehr: object = {}) => tu(() => senden('/api/maz', { ebene: ebene.ebene, aktion, ...mehr }));
  const springe = useGebremst((sekunden) => void befehl('springen', { sekunden }));

  const lautstaerke = regler ?? Number(ebene.daten.lautstaerke ?? 100);
  const stelleLaut = useGebremst((wert) => void tu(() => senden('/api/zahl', { ebene: ebene.ebene, feld: 'lautstaerke', wert })));
  const video = videoVon(produktion, { vorlage: ebene.vorlage, daten: ebene.daten });
  const folgt = ebene.daten.ende === 'weiter' && eintrag?.imAblauf;

  return (
    <div class="schnell maz">
      <div>
        <span class="stand" aria-label="Restzeit">
          {dauerText(dauer - stelle)}
        </span>
        <span class="leise">
          {maz.start === null ? 'Angehalten' : schleife ? 'Läuft in Schleife' : folgt ? 'Danach geht es weiter' : 'Läuft'}
          <br />
          {dauerText(Math.floor(stelle))} von {laengeText(maz.dauer)}
        </span>
      </div>
      <input
        type="range"
        onPointerUp={loslassen}
        aria-label="Stelle im Video"
        min={0}
        max={dauer}
        step={0.1}
        value={stelle}
        style={{ '--voll': `${(stelle / dauer) * 100}%` }}
        onInput={(e) => {
          setZieht(Number(e.currentTarget.value));
          springe(Number(e.currentTarget.value));
        }}
        onChange={() => setTimeout(() => setZieht(null), 300)}
      />
      <div>
        <button class="knopf breit" onClick={() => void befehl('umschalten')}>
          {maz.start === null ? 'Weiterspielen' : 'Pause'}
        </button>
        <button class="knopf" onClick={() => void befehl('von-vorn')}>
          Von vorn
        </button>
        <button class="knopf" aria-label="10 Sekunden zurück" onClick={() => void befehl('springen', { plus: -10 })}>
          −10 s
        </button>
        <button class="knopf" aria-label="10 Sekunden vor" onClick={() => void befehl('springen', { plus: 10 })}>
          +10 s
        </button>
      </div>
      {video && !video.ton ? (
        <p class="leise klein">Dieses Video hat keinen Ton.</p>
      ) : (
        <>
          <div class="laut">
            <small>Ton</small>
            <input
              type="range"
              onPointerUp={loslassen}
              aria-label="Lautstärke"
              min={0}
              max={100}
              value={lautstaerke}
              style={{ '--voll': `${lautstaerke}%` }}
              onInput={(e) => {
                setRegler(Number(e.currentTarget.value));
                stelleLaut(Number(e.currentTarget.value));
              }}
              onChange={() => setTimeout(() => setRegler(null), 400)}
            />
            <span class="wert">{lautstaerke} %</span>
          </div>
          <Tonmeter key={ebene.instanz} quelle={ausAusgaben} leer="Kein Ton" />
          {hier || !gewaehlt || zustand.rolle !== 'haupt' ? (
            <p class="leise klein">
              {gewaehlt ? `Zu hören über ${hier || gewaehlt}. ` : 'Der Ton ist überall aus. '}
              <button class="textknopf" onClick={zeigeTon}>
                Ändern
              </button>
            </p>
          ) : (
            <div class="stumm" role="alert">
              <p>
                <b>Der Ton ist gerade nirgends zu hören.</b> {zustand.ton.obs ? 'OBS oder vMix hat die Ausgabe nicht geöffnet.' : `${gewaehlt} spielt gerade nicht.`}
              </p>
              <button class="knopf" onClick={zeigeTon}>
                Tonausgang wählen
              </button>
            </div>
          )}
          {zustand.ton.fehler && <p role="alert">{zustand.ton.fehler}</p>}
        </>
      )}
    </div>
  );
}

// ----- Tonmeter -----

type Empfang = (werte: Werte) => void;
const hoerer = new Set<Empfang>();
/** Vom Kern gemeldete Lautstärke. Läuft an der Oberfläche vorbei, sonst würde sie zehnmal pro Sekunde neu gezeichnet. */
export const meldePegel: Empfang = (werte) => hoerer.forEach((h) => h(werte));
/** Was die Ausgaben gerade wirklich abspielen. Leer heißt: Es kommt nirgends Ton heraus. */
const ausAusgaben = (neu: Empfang) => (hoerer.add(neu), () => hoerer.delete(neu));

const UNTEN = -60;
const MARKEN = [-50, -40, -30, -20, -10, 0];
const dezibel = (wert: number) => 20 * Math.log10(Math.max(wert, 1e-6));
const ort = (db: number) => Math.min(1, Math.max(0, 1 - db / UNTEN));

/** Links und rechts in Dezibel, mit dem höchsten Wert seit Beginn. `quelle` meldet sich an und gibt das Abmelden zurück. */
function Tonmeter({ quelle, leer }: { quelle: (neu: Empfang) => () => unknown; leer: string }) {
  const kasten = useRef<HTMLDivElement>(null);
  const [spitze, setSpitze] = useState<number | null>(null);
  useEffect(() => {
    const seiten = [0, 1].map(() => ({ stand: 0, halt: 0, seit: 0 }));
    let zuletzt = 0;
    const abmelden = quelle((werte) => {
      zuletzt = performance.now();
      seiten.forEach((s, i) => {
        const o = ort(dezibel(werte[i]!));
        s.stand = Math.max(s.stand, o);
        if (o >= s.halt) Object.assign(s, { halt: o, seit: zuletzt });
      });
      setSpitze((alt) => Math.max(alt ?? 0, ...werte));
    });
    let bild = 0;
    let vorher = performance.now();
    const zeichne = (jetzt: number) => {
      seiten.forEach((s, i) => {
        s.stand = Math.max(0, s.stand - (jetzt - vorher) / (jetzt - zuletzt > 400 ? 300 : 2500));
        if (jetzt - s.seit > 1500) s.halt = s.stand;
        const spur = kasten.current?.children[i] as HTMLElement | undefined;
        spur?.style.setProperty('--stand', String(s.stand));
        spur?.style.setProperty('--halt', String(s.halt));
      });
      vorher = jetzt;
      bild = requestAnimationFrame(zeichne);
    };
    bild = requestAnimationFrame(zeichne);
    return () => {
      abmelden();
      cancelAnimationFrame(bild);
    };
  }, []);
  const db = dezibel(spitze ?? 0);
  const zuLaut = (spitze ?? 0) >= 0.999;
  return (
    <div class="tonmeter">
      <div class="meterkopf">
        <small>Pegel</small>
        <button type="button" class={zuLaut ? 'spitze zu-laut' : 'spitze'} title="Höchsten Wert zurücksetzen" onClick={() => setSpitze(null)}>
          {zuLaut ? 'Übersteuert, Ton leiser stellen' : db > UNTEN ? `Spitze ${zahl(db)} dB` : spitze === null ? leer : 'Kein Ton'}
        </button>
      </div>
      <div class="spuren" role="img" aria-label="Pegel links und rechts" ref={kasten}>
        {['L', 'R'].map((s) => (
          <div key={s} data-seite={s}>
            <span>
              <i />
              <b />
            </span>
          </div>
        ))}
      </div>
      <div class="skala" aria-hidden="true">
        {MARKEN.map((m) => (
          <span key={m} style={{ left: `${ort(m) * 100}%` }}>
            {zahl(m, 0)}
          </span>
        ))}
      </div>
    </div>
  );
}
const zahl = (wert: number, stellen = 1) => wert.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen }).replace('-', '−');

// ----- Tonausgang, Seite im Dialog "Produktion und Ausgabe" -----

export function Ton({ ton, tu }: { ton: TonStand; tu: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  /** undefined = wird geladen, null = dieses Grafiktool läuft ohne Programmfenster. */
  const [geraete, setGeraete] = useState<TonGeraet[] | null | undefined>();
  const lade = async () => setGeraete((await holen<{ geraete: TonGeraet[] | null }>('/api/ton')).geraete);
  useEffect(() => {
    void tu(lade);
    // Ein Interface wird oft erst eingesteckt, während dieses Fenster schon offen ist.
    const t = setInterval(() => void lade().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, []);
  const setze = (wunsch: object) => void tu(() => aendern('/api/ton', wunsch));
  const da = geraete?.find((g) => g.id === ton.geraet?.id) ?? geraete?.find((g) => g.name === ton.geraet?.name);
  return (
    <>
      <p class="leise">Hier wählst du, wo der Ton der Videos zu hören ist. Überall sonst bleiben sie stumm, damit nichts doppelt kommt.</p>
      <label class="haken oben">
        <input type="checkbox" checked={ton.obs} onChange={(e) => setze({ obs: e.currentTarget.checked })} />
        <span>
          OBS und vMix
          <span class="leise klein">Der Ton kommt zusammen mit dem Bild an. In OBS dafür in der Browser-Quelle „Audio über OBS steuern“ einschalten.</span>
        </span>
      </label>
      {geraete !== null && (
        <>
          <label class="haken oben">
            <input type="checkbox" checked={ton.ndi} onChange={(e) => setze({ ndi: e.currentTarget.checked })} />
            <span>
              NDI
              <span class="leise klein">Als Ton derselben NDI-Quelle, solange NDI eingeschaltet ist.</span>
            </span>
          </label>
          <label class="haken oben">
            <input type="checkbox" checked={ton.sdi} onChange={(e) => setze({ sdi: e.currentTarget.checked })} />
            <span>
              SDI (DeckLink)
              <span class="leise klein">Im SDI-Signal auf Kanal 1 und 2, solange SDI eingeschaltet ist.</span>
            </span>
          </label>
        </>
      )}
      {geraete !== null && (
        <div class="feld">
          <label for="ton-geraet">Gerät am Grafik-PC</label>
          <select id="ton-geraet" disabled={!geraete} value={da?.id ?? ton.geraet?.id ?? ''} onChange={(e) => setze({ geraet: geraete!.find((g) => g.id === e.currentTarget.value) ?? null })}>
            <option value="">Keines</option>
            {ton.geraet && !da && <option value={ton.geraet.id}>{ton.geraet.name}{geraete && ' (nicht angeschlossen)'}</option>}
            {geraete?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <p class="leise klein">Klinke und Audio-Interface stehen unter ihrem Namen in der Liste. Für HDMI wählst du den Eintrag mit dem Namen des Bildschirms oder Bildmischers.</p>
        </div>
      )}
      {ton.fehler && <p role="alert">{ton.fehler}</p>}
    </>
  );
}
