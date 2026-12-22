// Findet und lädt die NDI-Runtime, die auf dem PC installiert ist (mit NDI Tools oder einzeln). Das Grafiktool bringt
// sie nicht mit: Sie gehört Vizrt, und so benutzen alle Programme auf dem PC dieselbe, aktuelle Version.
// Aufrufe gehen über koffi direkt in die Bibliothek, ohne eigenen C++-Code.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { TON_RATE } from '../tonpuffer.ts';

/** "Diese Zeit bitte selbst einsetzen" (NDIlib_send_timecode_synthesize). */
const ZEIT_VON_NDI = 0x7fffffffffffffffn;
const BGRA = 0x41524742;
const PROGRESSIV = 1;
/** Ton als Kommazahlen, erst der ganze linke, dann der ganze rechte Kanal ('FLTP'). */
const FLTP = 0x70544c46;

function kandidaten(): string[] {
  const env = process.env;
  const mit = (datei: string, ordner: (string | undefined)[]) => ordner.filter((o): o is string => !!o).map((o) => path.join(o, datei));
  const laufzeit = [env.NDI_RUNTIME_DIR_V6, env.NDI_RUNTIME_DIR_V5];
  switch (process.platform) {
    case 'win32': {
      // Die Umgebungsvariable gilt nach der Installation erst ab der nächsten Anmeldung, deshalb auch die üblichen Ordner.
      const ndi = path.join(env.ProgramFiles ?? 'C:\\Program Files', 'NDI');
      return mit('Processing.NDI.Lib.x64.dll', [...laufzeit, path.join(ndi, 'NDI 6 Runtime', 'v6'), path.join(ndi, 'NDI 6 Tools', 'Runtime'), path.join(ndi, 'NDI 5 Runtime', 'v5'), path.join(ndi, 'NDI 5 Tools', 'Runtime')]);
    }
    case 'darwin':
      return mit('libndi.dylib', [...laufzeit, '/usr/local/lib', '/Library/NDI SDK for Apple/lib/macOS']);
    default:
      return ['libndi.so.6', 'libndi.so.5'].flatMap((d) => mit(d, [...laufzeit, '/usr/lib', '/usr/local/lib', '/usr/lib/x86_64-linux-gnu']));
  }
}

/** Pfad der NDI-Bibliothek oder null, wenn keine installiert ist. GRAFIKTOOL_NDI legt sie für Tests fest. */
export function findeNdi(): string | null {
  const fest = process.env.GRAFIKTOOL_NDI;
  return (fest === undefined ? kandidaten() : [fest]).find((p) => p && existsSync(p)) ?? null;
}

export interface NdiSender {
  /** Schickt ein Bild und wartet dabei, bis es an der Reihe ist. `bild` muss bis zum übernächsten Aufruf unverändert bleiben. */
  sende(bild: Uint8Array, breite: number, hoehe: number): void;
  /** Schickt ein Stück Ton. 1,0 ist die volle Aussteuerung. */
  sendeTon(links: Float32Array, rechts: Float32Array): void;
  empfaenger(): number;
  schliesse(): void;
}

export async function oeffneSender(bibliothek: string, name: string, rate: number): Promise<NdiSender> {
  const { default: koffi } = await import('koffi');
  const lib = koffi.load(bibliothek);
  // Ohne Namen, weil koffi jeden Namen nur einmal je Programmlauf erlaubt und der Sender mehrmals starten kann.
  const Anlegen = koffi.struct({ name: 'const char*', gruppen: 'const char*', taktVideo: 'bool', taktTon: 'bool' });
  const Video = koffi.struct({
    breite: 'int',
    hoehe: 'int',
    format: 'uint32',
    rateN: 'int',
    rateD: 'int',
    seitenverhaeltnis: 'float',
    halbbilder: 'int',
    timecode: 'int64',
    daten: 'void*',
    zeilenlaenge: 'int',
    metadaten: 'const char*',
    zeitstempel: 'int64',
  });
  const Ton = koffi.struct({
    rate: 'int',
    kanaele: 'int',
    werte: 'int',
    timecode: 'int64',
    format: 'uint32',
    daten: 'void*',
    kanallaenge: 'int',
    metadaten: 'const char*',
    zeitstempel: 'int64',
  });
  const initialisiere = lib.func('bool NDIlib_initialize()');
  const erstelle = lib.func('NDIlib_send_create', 'void*', [koffi.pointer(Anlegen)]);
  const zerstoere = lib.func('void NDIlib_send_destroy(void*)');
  const sende = lib.func('NDIlib_send_send_video_async_v2', 'void', ['void*', koffi.pointer(Video)]);
  const sendeTon = lib.func('NDIlib_send_send_audio_v3', 'void', ['void*', koffi.pointer(Ton)]);
  const verbindungen = lib.func('int NDIlib_send_get_no_connections(void*, uint32)');

  if (!initialisiere()) throw new Error('Der Prozessor dieses PCs ist zu alt für NDI.');
  const sender: unknown = erstelle({ name, gruppen: null, taktVideo: true, taktTon: false });
  if (!sender) throw new Error('NDI konnte die Quelle nicht anlegen. Sendet vielleicht schon ein anderes Programm mit demselben Namen?');
  return {
    sende(bild, breite, hoehe) {
      // Eine falsche Länge ließe NDI über das Ende des Speichers hinaus lesen.
      if (bild.byteLength !== breite * hoehe * 4) throw new Error(`Bild mit ${bild.byteLength} Bytes passt nicht zu ${breite} × ${hoehe}.`);
      sende(sender, { breite, hoehe, format: BGRA, rateN: rate * 1000, rateD: 1000, seitenverhaeltnis: 0, halbbilder: PROGRESSIV, timecode: ZEIT_VON_NDI, daten: bild, zeilenlaenge: breite * 4, metadaten: null, zeitstempel: 0 });
    },
    sendeTon(links, rechts) {
      const daten = new Float32Array(links.length * 2);
      daten.set(links);
      daten.set(rechts, links.length);
      sendeTon(sender, { rate: TON_RATE, kanaele: 2, werte: links.length, timecode: ZEIT_VON_NDI, format: FLTP, daten, kanallaenge: links.length * 4, metadaten: null, zeitstempel: 0 });
    },
    empfaenger: () => verbindungen(sender, 0) as number,
    schliesse: () => void zerstoere(sender),
  };
}
