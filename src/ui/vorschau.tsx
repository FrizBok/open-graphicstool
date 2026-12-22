// Vorschaubild einer Grafik: die echte Vorlage in klein, ohne sie auf Sendung zu geben.

import { useEffect, useRef, useState } from 'preact/hooks';
import { datenFuerVorlage } from '../ausgabe/daten.ts';
import type { Felddaten, Vorlage } from '../kern/typen.ts';
import { MAZ_ID } from '../kern/maz.ts';
import { stelleUhren } from '../kern/uhr.ts';
import { useDienste } from './dienste.ts';
import { videoVon, vorlageVon } from './helfer.ts';

export type Fenster = Window & Partial<Record<'update' | 'play' | 'stop' | 'next' | 'sofort', (daten?: string) => unknown>>;

// ----- Beobachter, gemeinsam für alle Vorschaubilder -----

const beiSicht = new WeakMap<Element, (sichtbar: boolean) => void>();
const beiGroesse = new WeakMap<Element, (breite: number) => void>();
const sicht = new IntersectionObserver((l) => l.forEach((x) => beiSicht.get(x.target)?.(x.isIntersecting)), { rootMargin: '300px', scrollMargin: '300px' } as IntersectionObserverInit);
const groesse = new ResizeObserver((l) => l.forEach((x) => beiGroesse.get(x.target)?.(x.contentRect.width)));

/** So lange bleibt ein Vorschaubild nach dem Wegscrollen noch geladen. */
const NACHLAUF = 5000;

// ----- Vorlagen mit mehreren Schritten -----

const mitSchritten = new Set<string>();
/** Kennt die Vorlage next()? Bekannt, sobald sie einmal in einer Vorschau zu sehen war. */
export const hatSchritte = (produktion: string, vorlage: string) => mitSchritten.has(`${produktion}/${vorlage}`);

// ----- Ausschnitt: kleine Grafiken im Vorschaubild näher heranholen -----

interface Ausschnitt {
  zoom: number;
  /** Punkt, um den vergrößert wird, als Anteil von Breite und Höhe. */
  x: number;
  y: number;
}
const GANZ: Ausschnitt = { zoom: 1, x: 0, y: 0 };

/** Sucht, wo in der Vorlage etwas zu sehen ist. Der Rand der Grafik zum Bildrand bleibt dabei maßstäblich erhalten. */
function messe(fenster: Window): Ausschnitt {
  const B = fenster.innerWidth;
  const H = fenster.innerHeight;
  let [x0, y0, x1, y1] = [B, H, 0, 0];
  for (const el of fenster.document.body.querySelectorAll<HTMLElement>('*:not(svg *)')) {
    const r = el.getBoundingClientRect();
    const [l, o, re, u] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(B, r.right), Math.min(H, r.bottom)];
    if (re - l < 2 || u - o < 2) continue;
    const s = fenster.getComputedStyle(el);
    if (s.visibility === 'hidden' || s.opacity === '0') continue;
    const malt =
      /^(img|svg|video|canvas)$/i.test(el.tagName) ||
      s.backgroundImage !== 'none' ||
      !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor) ||
      [...el.childNodes].some((n) => n.nodeType === 3 && !!n.nodeValue?.trim());
    if (!malt) continue;
    [x0, y0, x1, y1] = [Math.min(x0, l), Math.min(y0, o), Math.max(x1, re), Math.max(y1, u)];
  }
  const [b, h] = [x1 - x0, y1 - y0];
  if (b <= 0 || h <= 0) return GANZ;
  const zoom = Math.min(2, (B * 0.92) / b, (H * 0.8) / h);
  if (zoom < 1.1) return GANZ;
  return { zoom, x: b < B ? x0 / (B - b) : 0, y: h < H ? y0 / (H - h) : 0 };
}

/** Steht ein ausgefüllter Text im Randbereich, den manche Geräte abschneiden (5 % je Seite)? */
function textAmRand(fenster: Window, texte: string[]): boolean {
  const [B, H] = [fenster.innerWidth, fenster.innerHeight];
  const bereich = fenster.document.createRange();
  const lauf = fenster.document.createTreeWalker(fenster.document.body, NodeFilter.SHOW_TEXT);
  while (lauf.nextNode()) {
    const t = lauf.currentNode.nodeValue!.trim();
    if (t.length < 2 || !texte.some((x) => x.includes(t))) continue;
    bereich.selectNodeContents(lauf.currentNode);
    const r = bereich.getBoundingClientRect();
    // Einen Punkt Luft, weil gerundete Maße sonst Fehlalarm geben.
    if (r.width && (r.left < B * 0.05 - 1 || r.right > B * 0.95 + 1 || r.top < H * 0.05 - 1 || r.bottom > H * 0.95 + 1)) return true;
  }
  return false;
}

/** Fehlt einer vorbereiteten Grafik die Uhr, gilt wie auf Sendung und im Formular die Einstellung aus der Vorlage. */
const uhrBeispiele = (v: Vorlage): Felddaten => Object.fromEntries(v.felder.filter((f) => f.typ === 'uhr').map((f) => [f.id, f.beispiel]));

// ----- Bild -----

interface Melder {
  /** Bekommt das Fenster der Vorlage, sobald sie geladen ist. */
  onFenster?: (f: Fenster) => void;
  /** Fehler aus dem Skript der Vorlage, leer = läuft. */
  onFehler?: (text: string) => void;
  /** Ein Text steht zu nah am Bildrand. */
  onRand?: (amRand: boolean) => void;
}

export function Vorschau({ vorlage: id, daten, gross = false, ...melder }: { vorlage: string; daten: Felddaten; gross?: boolean } & Melder) {
  const { produktion, versatz, zustand } = useDienste();
  const vorlage = vorlageVon(produktion, id);
  const huelle = useRef<HTMLSpanElement>(null);
  const [breite, setBreite] = useState(0);
  const [sichtbar, setSichtbar] = useState(gross);

  useEffect(() => {
    const el = huelle.current!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    beiGroesse.set(el, setBreite);
    groesse.observe(el);
    if (!gross) {
      beiSicht.set(el, (da) => {
        clearTimeout(timer);
        if (da) setSichtbar(true);
        else timer = setTimeout(() => setSichtbar(false), NACHLAUF);
      });
      sicht.observe(el);
    }
    return () => {
      clearTimeout(timer);
      groesse.unobserve(el);
      sicht.unobserve(el);
    };
  }, [gross]);

  const { breite: B, hoehe: H } = produktion.aufloesung;
  const video = videoVon(produktion, { vorlage: id, daten });
  const ohneBild = !vorlage ? 'Vorlage fehlt' : id !== MAZ_ID ? '' : !daten.video ? 'Noch kein Video' : !video ? 'Video fehlt' : video.fehler && 'Nicht abspielbar';
  return (
    <span class="bild" ref={huelle} aria-hidden="true" style={{ aspectRatio: `${B} / ${H}`, '--verhaeltnis': String(B / H) }}>
      {vorlage && !ohneBild && sichtbar && breite > 0 && (
        <Rahmen
          key={`${produktion.id}/${id}/${zustand.vorlagenStand}`}
          kennung={`${produktion.id}/${id}`}
          url={`/p/${encodeURIComponent(produktion.id)}/vorlagen/${encodeURIComponent(id)}/index.html`}
          vorlage={vorlage}
          json={datenFuerVorlage(produktion, id, stelleUhren(vorlage, { ...uhrBeispiele(vorlage), ...daten }, Date.now() + versatz), versatz)}
          breite={breite}
          gross={gross}
          {...melder}
        />
      )}
      {ohneBild && <span class="bild-fehler">{ohneBild}</span>}
    </span>
  );
}

function Rahmen({ kennung, url, vorlage, json, breite, gross, onFenster, onFehler, onRand }: { kennung: string; url: string; vorlage: Vorlage; json: string; breite: number; gross: boolean } & Melder) {
  const { produktion } = useDienste();
  const { breite: B, hoehe: H } = produktion.aufloesung;
  const rahmen = useRef<HTMLIFrameElement>(null);
  const [bereit, setBereit] = useState(false);
  const [fehler, setFehler] = useState(false);
  const [ausschnitt, setAusschnitt] = useState(GANZ);
  const messungen = useRef<ReturnType<typeof setTimeout>[]>([]);

  const rufe = (fn: () => unknown) => {
    try {
      const r = fn();
      // Kein "instanceof": Das Promise stammt aus dem Fenster der Vorlage.
      if (r && typeof (r as Promise<unknown>).then === 'function') (r as Promise<unknown>).then(undefined, gescheitert);
      return true;
    } catch (e) {
      gescheitert(e);
      return false;
    }
  };
  const gescheitert = (e: unknown) => {
    console.warn(`Vorschau von "${kennung}":`, e);
    setFehler(true);
    onFehler?.(String((e as Error | null)?.message ?? e));
  };

  /** Zweimal messen: gleich, und wenn Schriften und Bilder da sind. */
  const messeGleich = () => {
    messungen.current.forEach(clearTimeout);
    if (gross) {
      if (!onRand) return;
      const texte = vorlage.felder.filter((f) => f.typ === 'text' || f.typ === 'mehrzeilig').map((f) => String((JSON.parse(json) as Felddaten)[f.id] ?? ''));
      messungen.current = [setTimeout(() => {
        const f = rahmen.current?.contentWindow;
        if (f?.document.body) onRand(textAmRand(f, texte));
      }, 900)];
      return;
    }
    messungen.current = [60, 900].map((ms) =>
      setTimeout(() => {
        const f = rahmen.current?.contentWindow;
        if (!f?.document.body) return;
        const neu = messe(f);
        setAusschnitt((alt) => (Math.abs(alt.zoom - neu.zoom) + Math.abs(alt.x - neu.x) + Math.abs(alt.y - neu.y) < 0.02 ? alt : neu));
        // Endlose Bewegung kostet Rechenleistung und lenkt in kleinen Bildern nur ab.
        for (const a of f.document.getAnimations()) if (a.effect?.getTiming().iterations === Infinity) a.pause();
      }, ms),
    );
  };
  useEffect(() => () => messungen.current.forEach(clearTimeout), []);

  const geladen = () => {
    const f = rahmen.current?.contentWindow as Fenster | null | undefined;
    if (!f) return;
    // Eine leere Funktion heißt: Die Vorlage kennt den Befehl, hat aber nur einen Schritt.
    if (typeof f.next === 'function' && !/\{\s*\}$/.test(String(f.next))) mitSchritten.add(kennung);
    onFehler?.('');
    f.addEventListener('error', (ev) => ev.message && onFehler?.(ev.message));
    f.addEventListener('unhandledrejection', (ev) => onFehler?.(String((ev.reason as Error | null)?.message ?? ev.reason)));
    if (rufe(() => f.update?.(json)) && rufe(() => (typeof f.sofort === 'function' ? f.sofort() : f.play?.()))) setFehler(false);
    setBereit(true);
    onFenster?.(f);
    messeGleich();
  };

  useEffect(() => {
    if (!bereit) return;
    const f = rahmen.current?.contentWindow as Fenster | null | undefined;
    if (rufe(() => f?.update?.(json))) setFehler(false);
    messeGleich();
  }, [json]);

  const v = vorlage.anpassbar ? produktion.aufloesung : vorlage.aufloesung;
  const s = Math.min(B / v.breite, H / v.hoehe);
  const k = (breite / B) * ausschnitt.zoom;
  const hoehe = (breite * H) / B;
  const x = (breite - B * k) * ausschnitt.x + ((B - v.breite * s) / 2) * k;
  const y = (hoehe - H * k) * ausschnitt.y + ((H - v.hoehe * s) / 2) * k;
  return (
    <>
      <iframe
        ref={rahmen}
        src={url}
        tabIndex={-1}
        scrolling="no"
        onLoad={geladen}
        style={{ width: `${v.breite}px`, height: `${v.hoehe}px`, transform: `translate(${x}px, ${y}px) scale(${s * k})`, opacity: bereit ? 1 : 0 }}
      />
      {fehler && <span class="bild-fehler">Fehler in der Vorlage</span>}
    </>
  );
}
