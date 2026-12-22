// Eigener Thread für SDI. Er sucht nach Karten oder hält eine Karte mit Bildern versorgt. Den Takt gibt die Karte vor.
// Im Hauptprozess würden der Treiber und das Warten die Bedienung anhalten.

import { parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';
import { SDI_FORMATE, type SdiFormat, type SdiGeraet } from '../../kern/typen.ts';
import { Bildpuffer, uhr } from '../bildpuffer.ts';
import { Tonpuffer, tonVorrat } from '../tonpuffer.ts';
import type { FensterBild, FensterTon } from '../unsichtbar.ts';
import { oeffneTreiber } from './decklink.ts';

export type SdiAuftrag = { art: 'suche' } | { art: 'ausgabe'; geraet: string; format: SdiFormat; mitMaske: boolean };
export type AnSdi = 'stopp' | FensterBild | FensterTon;
export type VonSdi = { art: 'geraete'; installiert: boolean; geraete: SdiGeraet[] } | { art: 'laeuft' } | { art: 'fehler'; text: string };

/** Gibt die Karte so lange kein Bild aus, stimmt etwas nicht. */
const STILLSTAND = 2000;

const port = parentPort!;
const melde = (n: VonSdi) => port.postMessage(n);
const wecker = new Int32Array(new SharedArrayBuffer(4));

async function laufe(): Promise<void> {
  const auftrag = workerData as SdiAuftrag;
  const treiber = await oeffneTreiber();
  if (auftrag.art === 'suche') return melde({ art: 'geraete', installiert: !!treiber, geraete: treiber?.geraete() ?? [] });
  if (!treiber) throw new Error('Auf diesem PC fehlt der Treiber „Blackmagic Desktop Video“.');

  const f = SDI_FORMATE.find((x) => x.format === auftrag.format)!;
  const sender = treiber.oeffne(auftrag.geraet, auftrag.format, auftrag.mitMaske);
  try {
    // Der Mischer bekommt das Bild mit der Maske verrechnet ("Pre Multiplied Key"), wie bei der Ausgabe auf zwei Bildschirme.
    const puffer = new Bildpuffer(f.breite, f.hoehe, { vorrat: f.halbbilder ? 4 : 2, verrechnet: true, wartezeit: 1000 / f.rate });
    const ton = new Tonpuffer(tonVorrat(puffer.wartezeit));
    let gemeldet = false;
    let zuletzt = performance.now();
    for (;;) {
      let post: { message: AnSdi } | undefined;
      while ((post = receiveMessageOnPort(port) as { message: AnSdi } | undefined)) {
        if (post.message === 'stopp') return;
        if ('links' in post.message) {
          ton.nimm(post.message.links, post.message.rechts);
          continue;
        }
        const { breite, hoehe, daten, zeit } = post.message;
        if (breite === f.breite && hoehe === f.hoehe) puffer.nimm(breite, hoehe, new Uint8Array(daten), zeit);
      }
      if (sender.wartend() < sender.soll) {
        const jetzt = uhr();
        const erstes = puffer.naechstes(jetzt).daten;
        // Das zweite Halbbild ist erst ein Halbbild später zu sehen.
        const zweites = f.halbbilder ? puffer.naechstes(jetzt + 1000 / f.rate).daten : undefined;
        ton.vorrat = tonVorrat(puffer.wartezeit);
        sender.plane(erstes, zweites, (anzahl) => ton.hole(anzahl));
        zuletzt = performance.now();
      } else {
        if (!gemeldet) melde({ art: 'laeuft' });
        gemeldet = true;
        if (performance.now() - zuletzt > STILLSTAND) throw new Error('Die Karte gibt keine Bilder mehr aus.');
        Atomics.wait(wecker, 0, 0, 2);
      }
    }
  } finally {
    sender.schliesse();
  }
}

laufe().then(
  () => process.exit(0),
  (e: unknown) => {
    melde({ art: 'fehler', text: e instanceof Error ? e.message : String(e) });
    port.close();
  },
);
