// Liest aus dem Kopf einer Videodatei, was die Bedienung wissen muss: Länge, Größe, Ton, Transparenz und ob der Browser sie abspielen kann.
// Gelesen werden nur die Verzeichnisse der Datei, nie der Film selbst. Das geht auch bei vielen Gigabyte sofort.

import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import type { VideoInfo } from './typen.ts';

export const VIDEO_ENDUNGEN = /\.(mp4|m4v|mov|webm)$/i;

type Befund = Omit<VideoInfo, 'pfad' | 'groesse'>;
interface Spuren {
  dauer: number;
  breite: number;
  hoehe: number;
  transparent: boolean;
  video: string | null;
  audio: string | null;
}

/** Mehr liest das Programm nie in den Speicher. Selbst bei Stunden an Material ist das Verzeichnis viel kleiner. */
const MAX_KOPF = 64 * 1024 * 1024;

const VIDEO_GUT = ['avc1', 'avc3', 'vp08', 'vp09', 'av01', 'V_VP8', 'V_VP9', 'V_AV1'];
const HEVC = ['hvc1', 'hev1', 'dvh1', 'dvhe', 'V_MPEGH/ISO/HEVC'];
const AUDIO_GUT = ['mp4a', 'Opus', 'fLaC', '.mp3', 'A_OPUS', 'A_VORBIS'];
const NAMEN: [RegExp, string][] = [
  [/^ap[ch4]/, 'ProRes'],
  [/^AVdn|^AVdh/, 'DNxHD'],
  [/^mp4v/, 'MPEG-4 Visual'],
  [/^(ac-3|ec-3)/, 'Dolby'],
  [/^(lpcm|sowt|twos|in24|in32|fl32|ipcm|fpcm|raw )/, 'unkomprimiert (PCM)'],
];
const nameVon = (code: string) => NAMEN.find(([muster]) => muster.test(code))?.[1] ?? code.trim();
const BITTE = 'Speichere das Video bitte als MP4 (H.264 mit AAC-Ton).';

class Kaputt extends Error {}

async function lies(datei: FileHandle, stelle: number, laenge: number): Promise<Buffer> {
  const b = Buffer.alloc(laenge);
  const { bytesRead } = await datei.read(b, 0, laenge, stelle);
  return b.subarray(0, bytesRead);
}

// ----- MP4 und MOV: Kästen aus Länge, Name und Inhalt -----

function* kaesten(b: Buffer): Generator<{ name: string; inhalt: Buffer }> {
  let p = 0;
  while (p + 8 <= b.length) {
    let groesse = b.readUInt32BE(p);
    const name = b.toString('latin1', p + 4, p + 8);
    let kopf = 8;
    if (groesse === 1 && p + 16 <= b.length) {
      groesse = Number(b.readBigUInt64BE(p + 8));
      kopf = 16;
    } else if (groesse === 0) groesse = b.length - p;
    if (groesse < kopf) return;
    yield { name, inhalt: b.subarray(p + kopf, p + groesse) };
    p += groesse;
  }
}
const kasten = (b: Buffer | undefined, ...pfad: string[]): Buffer | undefined => {
  let x = b;
  for (const name of pfad) x = x && [...kaesten(x)].find((k) => k.name === name)?.inhalt;
  return x;
};

/** Länge aus mvhd oder mehd: Version 1 hat 64 Bit breite Zeiten. */
function mp4Dauer(moov: Buffer): number {
  const mvhd = kasten(moov, 'mvhd');
  if (!mvhd) throw new Kaputt();
  const lang = mvhd[0] === 1;
  const takt = mvhd.readUInt32BE(lang ? 20 : 12);
  let dauer = lang ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16);
  if (dauer === 0xffffffff) dauer = 0;
  const mehd = kasten(moov, 'mvex', 'mehd');
  if (mehd) dauer = Math.max(dauer, mehd[0] === 1 ? Number(mehd.readBigUInt64BE(4)) : mehd.readUInt32BE(4));
  return takt ? (dauer / takt) * 1000 : 0;
}

function liesMoov(moov: Buffer): Spuren {
  const s: Spuren = { dauer: mp4Dauer(moov), breite: 0, hoehe: 0, transparent: false, video: null, audio: null };
  for (const { name, inhalt } of kaesten(moov)) {
    if (name !== 'trak') continue;
    const art = kasten(inhalt, 'mdia', 'hdlr')?.toString('latin1', 8, 12);
    // stsd: 8 Byte Kopf, danach die Beschreibung der Spur als Kasten mit dem Codec als Namen.
    const stsd = kasten(inhalt, 'mdia', 'minf', 'stbl', 'stsd');
    const spur = stsd && [...kaesten(stsd.subarray(8))][0];
    if (!spur) continue;
    if (art === 'vide' && !s.video) {
      s.video = spur.name;
      s.breite = spur.inhalt.readUInt16BE(24);
      s.hoehe = spur.inhalt.readUInt16BE(26);
    } else if (art === 'soun' && !s.audio) s.audio = spur.name;
  }
  return s;
}

/**
 * Aufnahmen aus OBS stehen oft in Stücken in der Datei (Fragmented MP4), dann fehlt die Gesamtlänge im Verzeichnis.
 * Sie ergibt sich aus dem letzten Stück: sein Beginn und die Dauer seiner Bilder.
 */
function dauerAusStueck(moov: Buffer, moof: Buffer): number {
  let laengste = 0;
  for (const { name, inhalt: traf } of kaesten(moof)) {
    if (name !== 'traf') continue;
    const tfhd = kasten(traf, 'tfhd');
    const tfdt = kasten(traf, 'tfdt');
    if (!tfhd || !tfdt) continue;
    const id = tfhd.readUInt32BE(4);
    const spur = [...kaesten(moov)].find((k) => k.name === 'trak' && kasten(k.inhalt, 'tkhd')?.readUInt32BE(kasten(k.inhalt, 'tkhd')![0] === 1 ? 20 : 12) === id)?.inhalt;
    const mdhd = kasten(spur, 'mdia', 'mdhd');
    if (!mdhd) continue;
    const takt = mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12);
    const trex = [...kaesten(kasten(moov, 'mvex') ?? Buffer.alloc(0))].find((k) => k.name === 'trex' && k.inhalt.readUInt32BE(4) === id)?.inhalt;
    // Welche freiwilligen Angaben folgen, steht in den Merkern am Anfang jedes Kastens.
    const merker = tfhd.readUIntBE(1, 3);
    const jeBild = merker & 0x8 ? tfhd.readUInt32BE(8 + (merker & 0x1 ? 8 : 0) + (merker & 0x2 ? 4 : 0)) : (trex?.readUInt32BE(12) ?? 0);
    let dauer = tfdt[0] === 1 ? Number(tfdt.readBigUInt64BE(4)) : tfdt.readUInt32BE(4);
    for (const { name: n, inhalt: trun } of kaesten(traf)) {
      if (n !== 'trun') continue;
      const m = trun.readUIntBE(1, 3);
      const anzahl = trun.readUInt32BE(4);
      if (!(m & 0x100)) {
        dauer += anzahl * jeBild;
        continue;
      }
      const breite = 4 * [0x100, 0x200, 0x400, 0x800].filter((x) => m & x).length;
      const anfang = 8 + (m & 0x1 ? 4 : 0) + (m & 0x4 ? 4 : 0);
      for (let i = 0; i < anzahl; i++) dauer += trun.readUInt32BE(anfang + i * breite);
    }
    if (takt) laengste = Math.max(laengste, (dauer / takt) * 1000);
  }
  return laengste;
}

async function liesMp4(datei: FileHandle, groesse: number): Promise<Spuren> {
  let p = 0;
  let moov: Buffer | null = null;
  let stueck: { stelle: number; laenge: number } | null = null;
  while (p + 8 <= groesse) {
    const kopf = await lies(datei, p, 16);
    let laenge = kopf.readUInt32BE(0);
    const name = kopf.toString('latin1', 4, 8);
    if (laenge === 1) laenge = Number(kopf.readBigUInt64BE(8));
    else if (laenge === 0) laenge = groesse - p;
    // Beim ersten Kasten zeigt sich, ob es überhaupt ein MP4 ist.
    if (laenge < 8 || !/^[\x20-\x7e]{4}$/.test(name)) throw new Kaputt();
    if (name === 'moov' || name === 'moof') {
      if (laenge > MAX_KOPF) throw new Kaputt();
      if (name === 'moof' && p + laenge <= groesse) stueck = { stelle: p, laenge };
      if (name === 'moov') {
        if (p + laenge > groesse) throw new Kaputt();
        moov = [...kaesten(await lies(datei, p, laenge))][0]!.inhalt;
        if (mp4Dauer(moov) > 0) break;
      }
    }
    p += laenge;
  }
  if (!moov) throw new Kaputt();
  const spuren = liesMoov(moov);
  if (!spuren.dauer && stueck) spuren.dauer = dauerAusStueck(moov, [...kaesten(await lies(datei, stueck.stelle, stueck.laenge))][0]!.inhalt);
  return spuren;
}

// ----- WebM: Elemente aus Kennung, Länge und Inhalt (EBML) -----

function zahlLaenge(erstes: number): number {
  const n = Math.clz32(erstes) - 23;
  if (n > 8) throw new Kaputt();
  return n;
}
/** `offen`: Länge unbekannt, das Element reicht bis zum Ende. Kommt bei Aufnahmen vor, die nicht zu Ende geschrieben wurden. */
function* elemente(b: Buffer, start = 0): Generator<{ id: number; inhalt: Buffer; offen: boolean }> {
  let p = start;
  while (p < b.length) {
    const idLaenge = zahlLaenge(b[p]!);
    if (p + idLaenge >= b.length || idLaenge > 4) return;
    const id = b.readUIntBE(p, idLaenge);
    p += idLaenge;
    const n = zahlLaenge(b[p]!);
    if (p + n > b.length) return;
    let laenge = BigInt(b[p]! & (0xff >> n));
    for (let i = 1; i < n; i++) laenge = laenge * 256n + BigInt(b[p + i]!);
    const offen = laenge === (1n << BigInt(7 * n)) - 1n;
    p += n;
    const ende = offen ? b.length : p + Number(laenge);
    yield { id, inhalt: b.subarray(p, ende), offen };
    p = ende;
  }
}
const ganz = (b: Buffer) => b.reduce((n, x) => n * 256 + x, 0);

async function liesWebm(datei: FileHandle, groesse: number): Promise<Spuren> {
  // Info und Tracks stehen vor dem ersten Bild, also ganz vorn.
  const b = await lies(datei, 0, Math.min(groesse, 4 * 1024 * 1024));
  const segment = [...elemente(b)].find((e) => e.id === 0x18538067)?.inhalt;
  if (!segment) throw new Kaputt();
  const s: Spuren = { dauer: 0, breite: 0, hoehe: 0, transparent: false, video: null, audio: null };
  for (const e of elemente(segment)) {
    if (e.id === 0x1f43b675) break; // Ab hier kommen Bilder.
    if (e.id === 0x1549a966) {
      let takt = 1000000;
      let dauer = 0;
      for (const x of elemente(e.inhalt)) {
        if (x.id === 0x2ad7b1) takt = ganz(x.inhalt);
        if (x.id === 0x4489) dauer = x.inhalt.length === 4 ? x.inhalt.readFloatBE(0) : x.inhalt.readDoubleBE(0);
      }
      s.dauer = (dauer * takt) / 1000000;
    }
    if (e.id !== 0x1654ae6b) continue;
    for (const spur of elemente(e.inhalt)) {
      if (spur.id !== 0xae) continue;
      const teile = [...elemente(spur.inhalt)];
      const codec = teile.find((x) => x.id === 0x86)?.inhalt.toString('latin1').replace(/\0+$/, '') ?? '';
      const art = ganz(teile.find((x) => x.id === 0x83)?.inhalt ?? Buffer.alloc(0));
      if (art === 1 && !s.video) {
        s.video = codec;
        for (const x of elemente(teile.find((t) => t.id === 0xe0)?.inhalt ?? Buffer.alloc(0))) {
          if (x.id === 0xb0) s.breite = ganz(x.inhalt);
          if (x.id === 0xba) s.hoehe = ganz(x.inhalt);
          if (x.id === 0x53c0) s.transparent = ganz(x.inhalt) === 1;
        }
      } else if (art === 2 && !s.audio) s.audio = codec;
    }
  }
  return s;
}

// ----- Urteil -----

/** Darüber kommt vor allem OBS nicht mehr nach: Ein Sprung dauert dann Sekunden, und so lange fehlt der Ton. In Mbit/s. */
const SCHWER_AB = 30;

function beurteile(s: Spuren, groesse: number): Befund {
  const { dauer, breite, hoehe, transparent, video, audio } = s;
  const ton = audio !== null && AUDIO_GUT.includes(audio);
  let fehler = '';
  let hinweis = '';
  if (!video) fehler = 'In dieser Datei ist kein Bild.';
  else if (!VIDEO_GUT.includes(video) && !HEVC.includes(video)) fehler = `Das Bildformat ${nameVon(video)} kann das Grafiktool nicht abspielen. ${BITTE}`;
  else if (!(dauer > 0)) fehler = `Die Länge des Videos steht nicht in der Datei, vielleicht wurde die Aufnahme abgebrochen. ${BITTE}`;
  else if (HEVC.includes(video)) hinweis = `H.265 läuft nicht auf jedem PC und nicht in OBS. Sicherer ist MP4 mit H.264.`;
  const mbit = (groesse * 8) / 1000 / dauer;
  if (!fehler && !hinweis && mbit > SCHWER_AB) hinweis = `Das Video hat ${Math.round(mbit)} Mbit/s. In OBS kann der Ton beim Start und beim Springen aussetzen. Sicherer ist ein Export in der Auflösung der Produktion mit höchstens 20 Mbit/s und einem Keyframe pro Sekunde.`;
  if (!fehler && audio !== null && !ton) hinweis = `Das Tonformat ${nameVon(audio)} kann das Grafiktool nicht abspielen, das Video bleibt stumm. ${BITTE}`;
  return { dauer: Math.round(dauer), breite, hoehe, ton, transparent, fehler, hinweis };
}

export async function untersucheVideo(pfad: string): Promise<Befund> {
  const datei = await fs.open(pfad, 'r');
  try {
    const { size } = await datei.stat();
    const istWebm = (await lies(datei, 0, 4)).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    return beurteile(await (istWebm ? liesWebm(datei, size) : liesMp4(datei, size)), size);
  } catch (e) {
    if (!(e instanceof Kaputt) && !(e instanceof RangeError)) throw e;
    return { dauer: 0, breite: 0, hoehe: 0, ton: false, transparent: false, fehler: `Die Datei ist kein lesbares Video oder noch nicht vollständig. ${BITTE}`, hinweis: '' };
  } finally {
    await datei.close();
  }
}
