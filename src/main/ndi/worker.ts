// Eigener Thread für NDI. Er schickt gleichmäßig Bilder und wartet dazwischen in der NDI-Bibliothek, die den Takt vorgibt.
// Im Hauptprozess würde dieses Warten die Bedienung anhalten.

import { parentPort, receiveMessageOnPort, workerData } from 'node:worker_threads';
import { Bildpuffer, uhr } from '../bildpuffer.ts';
import { TON_RATE, Tonpuffer, tonVorrat } from '../tonpuffer.ts';
import type { FensterBild, FensterTon } from '../unsichtbar.ts';
import { oeffneSender } from './bibliothek.ts';

export interface NdiStart {
  bibliothek: string;
  name: string;
  rate: number;
  breite: number;
  hoehe: number;
}
export type AnWorker = 'stopp' | FensterBild | FensterTon;
export type VomWorker = { art: 'empfaenger'; anzahl: number } | { art: 'fehler'; text: string };

const port = parentPort!;
const melde = (n: VomWorker) => port.postMessage(n);

async function laufe(): Promise<void> {
  const start = workerData as NdiStart;
  const sender = await oeffneSender(start.bibliothek, start.name, start.rate);
  const puffer = new Bildpuffer(start.breite, start.hoehe, { wartezeit: 1000 / start.rate });
  const ton = new Tonpuffer(tonVorrat(puffer.wartezeit));
  let empfaenger = 0;
  try {
    for (;;) {
      let post: { message: AnWorker } | undefined;
      while ((post = receiveMessageOnPort(port) as { message: AnWorker } | undefined)) {
        if (post.message === 'stopp') return;
        if ('links' in post.message) ton.nimm(post.message.links, post.message.rechts);
        else puffer.nimm(post.message.breite, post.message.hoehe, new Uint8Array(post.message.daten), post.message.zeit);
      }
      const b = puffer.naechstes(uhr());
      ton.vorrat = tonVorrat(puffer.wartezeit);
      if (empfaenger) sender.sendeTon(...ton.hole(TON_RATE / start.rate));
      sender.sende(b.daten, b.breite, b.hoehe);
      const anzahl = sender.empfaenger();
      if (anzahl !== empfaenger) {
        empfaenger = anzahl;
        if (!anzahl) {
          puffer.leere();
          ton.leere();
        }
        melde({ art: 'empfaenger', anzahl });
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
