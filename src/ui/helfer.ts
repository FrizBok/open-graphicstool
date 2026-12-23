// Namen und Einordnung der Grafiken, so wie die Bedienoberfläche sie zeigt. Ohne Netzwerk und ohne DOM.

import { MAZ_ID, MAZ_VORLAGE, vorlageVon } from '../kern/maz.ts';
import { spotFeld } from '../kern/spots.ts';
import type { Aufloesung, AusgabenStand, Eintrag, Feld, Felddaten, Feldwert, Produktion, TonStand, Uhrwert, VideoInfo, Vorlage, ZustandNachricht } from '../kern/typen.ts';

export { vorlageVon };

/** Felder, deren Inhalt eine Grafik am besten benennt. */
const TITELFELD = /^(name\d*|titel|title|ueberschrift|headline)$/i;

export function titelAusDaten(vorlage: Vorlage | null, daten: Felddaten): string {
  for (const f of vorlage?.felder ?? []) {
    if (f.typ === 'video' && daten[f.id]) return dateiStamm(String(daten[f.id]).split('/').at(-1)!);
    if ((f.typ !== 'text' && f.typ !== 'mehrzeilig') || !TITELFELD.test(f.id)) continue;
    const text = String(daten[f.id] ?? '').replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return '';
}

export function titelVon(e: Eintrag, vorlage: Vorlage | null): string {
  return e.name || titelAusDaten(vorlage, e.daten) || vorlage?.name || e.vorlage;
}

/** Zeile unter dem Titel. Leer, wenn sie nur den Titel wiederholen würde. */
export function artVon(e: Eintrag, vorlage: Vorlage | null): string {
  if (!vorlage) return 'Vorlage fehlt oder hat Fehler';
  return vorlage.name === titelVon(e, vorlage) ? '' : vorlage.name;
}

/** Das Video einer MAZ, null bei allen anderen Grafiken und wenn die Datei fehlt. */
export const videoVon = (p: Produktion, e: Pick<Eintrag, 'vorlage' | 'daten'>): VideoInfo | null => (e.vorlage === MAZ_ID && p.videos.find((v) => v.pfad === e.daten.video)) || null;

/** Spielt eine Grafik diese Liste nacheinander ab? Dann gehören auch Videos hinein. */
export const spieltVideos = (p: Produktion, liste: string): boolean =>
  !!p.listen.find((l) => l.id === liste)?.eintraege.some((x) => x.video) ||
  p.vorlagen.some((v) => {
    const f = spotFeld(v.vorlage);
    return !!f && (f.beispiel === liste || p.eintraege.some((e) => e.vorlage === v.id && e.daten[f.id] === liste));
  });

/** Wie artVon, bei einer MAZ mit der Länge. */
export function unterzeile(e: Eintrag, p: Produktion): string {
  const video = videoVon(p, e);
  if (video) return `MAZ, ${video.fehler ? 'nicht abspielbar' : laengeText(video.dauer)}`;
  if (e.vorlage === MAZ_ID) return e.daten.video ? 'MAZ, Datei fehlt' : 'MAZ, noch ohne Video';
  return artVon(e, vorlageVon(p, e.vorlage));
}

export const GRUPPEN = ['Bauchbinden', 'Vollbilder', 'MAZen', 'Sponsoren', 'Weitere'];

/** Überschrift in der Übersicht, wenn bei der Grafik keine eigene eingetragen ist. */
export function gruppeAus(vorlage: Vorlage | null): string {
  if (!vorlage) return 'Weitere';
  if (vorlage === MAZ_VORLAGE) return 'MAZen';
  if (/bauchbinde|lower.?third/i.test(vorlage.name)) return 'Bauchbinden';
  if (/sponsor|partner|logo/i.test(vorlage.name)) return 'Sponsoren';
  return vorlage.ebene >= 3 ? 'Vollbilder' : 'Weitere';
}

/** Grafiken nach Überschrift: eigene Überschriften zuerst, danach die festen. */
export function gruppiert(eintraege: Eintrag[], p: Produktion): { name: string; eintraege: Eintrag[] }[] {
  const gruppen = new Map<string, Eintrag[]>();
  for (const e of eintraege) {
    const name = e.gruppe || gruppeAus(vorlageVon(p, e.vorlage));
    gruppen.set(name, [...(gruppen.get(name) ?? []), e]);
  }
  const rang = (n: string) => GRUPPEN.indexOf(n);
  return [...gruppen].map(([name, eintraege]) => ({ name, eintraege })).sort((a, b) => rang(a.name) - rang(b.name));
}

export function passtZurSuche(e: Eintrag, p: Produktion, suche: string): boolean {
  const s = suche.trim().toLowerCase();
  if (!s) return true;
  const v = vorlageVon(p, e.vorlage);
  const texte = [titelVon(e, v), v?.name ?? '', e.gruppe, ...(v?.felder ?? []).filter((f) => f.typ === 'text' || f.typ === 'mehrzeilig').map((f) => String(e.daten[f.id] ?? ''))];
  return texte.join(' ').toLowerCase().includes(s);
}

/** Gilt "wenn" aus der Vorlage gerade? Ohne Angabe immer. */
export const bedingungGilt = (wenn: Feld['wenn'], daten: Felddaten): boolean => !wenn || [wenn.wert].flat().includes(String(daten[wenn.feld] ?? ''));

/** Zahlen kommen aus dem Formular als Text. Ein leeres Feld bekommt im Kern den Standardwert. */
export function formularwerte(felder: Feld[], daten: Felddaten): Felddaten {
  const neu = { ...daten };
  for (const f of felder) {
    if (f.typ !== 'zahl' || typeof neu[f.id] === 'number') continue;
    const text = String(neu[f.id] ?? '').trim().replace(',', '.');
    neu[f.id] = text && Number.isFinite(Number(text)) ? Number(text) : f.beispiel;
  }
  return neu;
}

/** Countdown, Spieluhr oder Darts. Alle drei ändern sich nur über eigene Befehle, nie mit dem Formular. */
export const istUhrfeld = (f: Feld) => f.typ === 'uhr' || f.typ === 'spieluhr' || f.typ === 'darts';

/** Gleicher Inhalt? Uhren zählen nicht mit, sie wirken immer sofort. */
export function gleicherInhalt(felder: Feld[], a: Felddaten, b: Felddaten): boolean {
  const text = (w: Feldwert | undefined) => String(w ?? '');
  return felder.every((f) => istUhrfeld(f) || text(a[f.id]) === text(b[f.id]));
}

/** Werte, mit denen eine neue Grafik anfängt. Uhren setzt der Kern selbst. */
export function startwerte(vorlage: Vorlage): Felddaten {
  return Object.fromEntries(vorlage.felder.filter((f) => !istUhrfeld(f)).map((f) => [f.id, f.beispiel]));
}

/** Sponsorenecke und Spielstand laufen neben dem Ablauf her, alles andere gehört hinein. */
export const startetImAblauf = (vorlage: Vorlage) => vorlage.ebene > 1;

export const aufloesungText = (a: Aufloesung) => `${a.breite} × ${a.hoehe}`;

const zwei = (n: number) => String(n).padStart(2, '0');

/** Sekunden als "9:05" oder "1:02:03". */
export function dauerText(sekunden: number): string {
  const s = Math.max(0, Math.ceil(sekunden));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${zwei(m)}:${zwei(s % 60)}` : `${m}:${zwei(s % 60)}`;
}

/** Länge eines Videos. Anders als eine Restzeit gerundet, sonst stünde bei 40,01 Sekunden 0:41. */
export const laengeText = (ms: number) => dauerText(Math.max(1, Math.round(ms / 1000)));

/** Uhrzeit in so vielen Minuten, auf die nächste volle Minute gerundet. */
export function uhrzeitIn(minuten: number, jetzt: number): string {
  const d = new Date(Math.round(jetzt / 60000) * 60000 + minuten * 60000);
  return `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
}

export const restSekunden = (u: Uhrwert, jetzt: number) => (u.ziel === null ? u.rest : u.ziel - jetzt) / 1000;

/** Dateigröße als "340 MB" oder "1,2 GB". */
export const groesseText = (bytes: number) => (bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`);

/** Wo der Ton der Videos in diesem Moment wirklich ankommt. Leer = nirgends, auch wenn ein Weg gewählt ist. */
export const tonKommtAn = (z: Pick<ZustandNachricht, 'ton' | 'obsOffen'>, a: Pick<AusgabenStand, 'ndi' | 'sdi'> | null): string =>
  tonText({
    ...z.ton,
    obs: z.ton.obs && z.obsOffen,
    geraet: z.ton.fehler ? null : z.ton.geraet,
    ndi: z.ton.ndi && !!a?.ndi.an && !a.ndi.fehler,
    sdi: z.ton.sdi && !!a?.sdi.laeuft && !a.sdi.fehler,
  });

/** Wo der Ton der Videos zu hören sein soll, leer = nirgends. */
export const tonText = (t: TonStand) => [t.obs && 'OBS und vMix', t.ndi && 'NDI', t.sdi && 'SDI', t.geraet?.name].filter(Boolean).join(', ');

export const MAZ_ARTEN = '.mp4,.m4v,.mov,.webm';
export const istVideo = (d: File) => MAZ_ARTEN.split(',').some((a) => d.name.toLowerCase().endsWith(a));

export const dateiStamm = (name: string) => name.replace(/\.[^.]+$/, '');
