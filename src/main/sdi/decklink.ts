// Spricht den Blackmagic-Treiber ("Desktop Video") an, der auf dem PC installiert ist. Er stellt COM-Objekte bereit.
// Die Aufrufe gehen über koffi direkt in deren Funktionstabelle, ohne eigenen C++-Code.
//
// Die Nummern sind die Plätze der Funktionen in der Tabelle, in der Reihenfolge aus dem DeckLink-SDK (0 bis 2 gehören
// IUnknown). IDeckLinkOutput und das Bild sind in der Fassung "v14_2_1" angesprochen: Der Treiber hat sie seit
// Version 11.5, und neuere Treiber bieten sie für ältere Programme weiter an.

import { SDI_FORMATE, type SdiFormat, type SdiGeraet } from '../../kern/typen.ts';
import { TON_RATE } from '../tonpuffer.ts';

type Zeiger = bigint;

const IID = {
  Iterator: '50FB36CD-3063-4B73-BDBB-958087F2D8BA',
  Attribute: '17D4BF8E-4911-473A-80A0-731CF6FF345B',
  Ausgang: 'BE2D9020-461E-442F-84B7-E949CB953B9D',
  Keyer: '89AFCAF5-65F8-421E-98F7-96FE5F5BFBA3',
};
const CLSID_ITERATOR = 'BA6C6F44-6DA5-4DCE-94AA-EE2D1372A676';

const vierZeichen = (s: string) => (s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3);
const BGRA = vierZeichen('BGRA');
const KEINE_UMWANDLUNG = vierZeichen('none');
const EXTERNER_KEYER = vierZeichen('keye');
const KENNUNG = vierZeichen('peid');
const DUPLEX = vierZeichen('dupx');
const DUPLEX_INAKTIV = vierZeichen('dxin');
/** DoesSupportVideoMode: auch mit Keyer (bmdSupportedVideoModeKeying). */
const MIT_KEYER = 1;
/** Ton als 32-Bit-Ganzzahlen, jedes Stück mit eigenem Zeitpunkt (bmdAudioOutputStreamTimestamped). */
const GANZZAHL_32 = 32;
const MIT_ZEITPUNKT = 2;

/** Kennung im SDK, Dauer eines Vollbilds in Schritten von 1/skala Sekunden. */
const MODI: Record<SdiFormat, { modus: number; dauer: number; skala: number }> = {
  '1080p50': { modus: vierZeichen('Hp50'), dauer: 1000, skala: 50000 },
  '1080i50': { modus: vierZeichen('Hi50'), dauer: 1000, skala: 25000 },
  '1080p25': { modus: vierZeichen('Hp25'), dauer: 1000, skala: 25000 },
  '1080p60': { modus: vierZeichen('Hp60'), dauer: 1000, skala: 60000 },
  '1080p5994': { modus: vierZeichen('Hp59'), dauer: 1001, skala: 60000 },
  '1080i5994': { modus: vierZeichen('Hi59'), dauer: 1001, skala: 30000 },
  '1080p30': { modus: vierZeichen('Hp30'), dauer: 1000, skala: 30000 },
  '1080p2997': { modus: vierZeichen('Hp29'), dauer: 1001, skala: 30000 },
  '720p50': { modus: vierZeichen('hp50'), dauer: 1000, skala: 50000 },
  '720p60': { modus: vierZeichen('hp60'), dauer: 1000, skala: 60000 },
  '720p5994': { modus: vierZeichen('hp59'), dauer: 1001, skala: 60000 },
};

/** So viele Millisekunden Bild liegen bereit, damit kurze Hänger am PC nicht zu sehen sind. */
const VORLAUF = 60;

export interface SdiSender {
  /** So viele Bilder sollen immer auf der Karte bereitliegen. */
  soll: number;
  wartend(): number;
  /**
   * Reiht ein Vollbild ein. Bei Halbbildern kommen die Zeilen abwechselnd aus dem ersten und dem späteren zweiten Bild.
   * `ton` liefert so viele Werte links und rechts, wie zu diesem Bild gehören. Sie kommen genau mit dem Bild aus der Karte.
   */
  plane(erstes: Uint8Array, zweites?: Uint8Array, ton?: (anzahl: number) => [Float32Array, Float32Array]): void;
  schliesse(): void;
}
export interface Treiber {
  geraete(): SdiGeraet[];
  oeffne(geraet: string, format: SdiFormat, mitMaske: boolean): SdiSender;
}

export const MASKE_FEHLT = 'Dieser Ausgang ist auf einen einzelnen SDI-Anschluss eingestellt. Für Bild und Maske im Programm „Blackmagic Desktop Video Setup“ unter „Connector Mapping“ zwei Anschlüsse wählen, zum Beispiel „SDI 1 & SDI 2“.';

/** null, wenn auf diesem PC kein Blackmagic-Treiber installiert ist. GRAFIKTOOL_DECKLINK legt für Tests eine Bibliothek fest. */
export async function oeffneTreiber(): Promise<Treiber | null> {
  const { default: koffi } = await import('koffi');
  const win = process.platform === 'win32';
  const fest = process.env.GRAFIKTOOL_DECKLINK;
  if (!fest && process.platform === 'darwin') return null;

  // Windows übergibt eine Kennung als Zeiger, Linux als Wert.
  const Kennung = win ? 'void*' : koffi.struct({ bytes: koffi.array('uint8', 16) });
  const kennung = (text: string): unknown => {
    const b = Buffer.from(text.replaceAll('-', ''), 'hex');
    if (!win) return { bytes: b };
    b.subarray(0, 4).reverse();
    b.subarray(4, 6).reverse();
    b.subarray(6, 8).reverse();
    return b;
  };
  const kopiere = koffi.load(win ? 'msvcrt.dll' : 'libc.so.6').func('memcpy', 'void*', ['void*', 'const void*', 'size_t']);
  // Unter Linux das `free` des laufenden Programms (null): Electron bringt eine eigene Speicherverwaltung mit, das aus libc passt dort nicht.
  const gibTextFrei = win ? koffi.load('oleaut32.dll').func('SysFreeString', 'void', ['void*']) : koffi.load(null).func('free', 'void', ['void*']);

  const funktion = (platz: number, ergebnis: string, ...argumente: (string | typeof Kennung)[]) => {
    const art = koffi.proto(ergebnis, ['void*', ...argumente]);
    return (objekt: Zeiger, ...werte: unknown[]): number => {
      const tabelle: unknown = koffi.decode(objekt, 'void*');
      return koffi.call(koffi.decode(tabelle, platz * 8, 'void*'), art, objekt, ...werte) as number;
    };
  };
  const frage = funktion(0, 'int32', Kennung, 'void*');
  const lasseLos = funktion(2, 'uint32');
  const Iterator = { naechstes: funktion(3, 'int32', 'void*') };
  const Geraet = { anzeigename: funktion(4, 'int32', 'void*') };
  const Attribute = { schalter: funktion(3, 'int32', 'uint32', 'void*'), zahl: funktion(4, 'int32', 'uint32', 'void*') };
  const Keyer = { an: funktion(3, 'int32', 'int32'), staerke: funktion(4, 'int32', 'uint8'), aus: funktion(7, 'int32') };
  const Bild = { bytes: funktion(8, 'int32', 'void*') };
  const Ausgang = {
    kann: funktion(3, 'int32', 'uint32', 'uint32', 'uint32', 'uint32', 'uint32', 'void*', 'void*'),
    an: funktion(7, 'int32', 'uint32', 'uint32'),
    aus: funktion(8, 'int32'),
    neuesBild: funktion(10, 'int32', 'int32', 'int32', 'int32', 'uint32', 'uint32', 'void*'),
    plane: funktion(13, 'int32', 'void*', 'int64', 'int64', 'int64'),
    wartend: funktion(15, 'int32', 'void*'),
    tonAn: funktion(16, 'int32', 'uint32', 'uint32', 'uint32', 'uint32'),
    tonAus: funktion(17, 'int32'),
    planeTon: funktion(21, 'int32', 'void*', 'uint32', 'int64', 'int64', 'void*'),
    starte: funktion(25, 'int32', 'int64', 'int64', 'double'),
    stoppe: funktion(26, 'int32', 'int64', 'void*', 'int64'),
    zeit: funktion(28, 'int32', 'int64', 'void*', 'void*'),
  };

  const hex = (hr: number) => `0x${(hr >>> 0).toString(16).padStart(8, '0')}`;
  const pruefe = (hr: number, was: string) => {
    if (hr < 0) throw new Error(`${was} (${hex(hr)}).`);
  };
  /** Ruft eine Funktion auf, die einen Zeiger liefert. null, wenn es nichts gibt. */
  const hole = (fn: (raus: Buffer) => number): Zeiger | null => {
    const raus = Buffer.alloc(8);
    return fn(raus) === 0 ? raus.readBigUInt64LE() || null : null;
  };
  const alsSchnittstelle = (objekt: Zeiger, iid: string) => hole((r) => frage(objekt, kennung(iid), r));
  /** Holt eine Schnittstelle, benutzt sie und gibt sie wieder frei. */
  const mit = <T,>(objekt: Zeiger | null, tu: (o: Zeiger) => T, sonst: T): T => {
    if (!objekt) return sonst;
    try {
      return tu(objekt);
    } finally {
      lasseLos(objekt);
    }
  };
  const lies = (fn: (raus: Buffer) => number): bigint | null => {
    const raus = Buffer.alloc(8);
    return fn(raus) === 0 ? raus.readBigInt64LE() : null;
  };

  let neuerIterator: () => Zeiger | null;
  if (fest || !win) {
    let lib;
    try {
      lib = koffi.load(fest ?? 'libDeckLinkAPI.so');
    } catch (e) {
      if (fest) throw e;
      return null;
    }
    const erstelle = lib.func('CreateDeckLinkIteratorInstance_0004', 'void*', []);
    neuerIterator = () => erstelle() as Zeiger | null;
  } else {
    const ole = koffi.load('ole32.dll');
    // Blackmagic verlangt einen Thread im Modus "Multithreaded" (0).
    pruefe(ole.func('CoInitializeEx', 'int32', ['void*', 'uint32'])(null, 0) as number, 'Windows konnte den Zugriff auf den Blackmagic-Treiber nicht vorbereiten');
    const erstelle = ole.func('CoCreateInstance', 'int32', ['void*', 'void*', 'uint32', 'void*', 'void*']);
    const ALLE = 23;
    neuerIterator = () => hole((r) => erstelle(kennung(CLSID_ITERATOR), null, ALLE, kennung(IID.Iterator), r) as number);
  }
  // Vorrang für den Thread, der die Karte versorgt. Sonst verdrängt ihn das Zeichnen einer Grafik, wenn der Prozessor ausgelastet ist.
  const bekommeVorrang = () => {
    if (!win) return;
    const kernel = koffi.load('kernel32.dll');
    const HOECHSTER = 2;
    kernel.func('SetThreadPriority', 'int32', ['void*', 'int32'])(kernel.func('GetCurrentThread', 'void*', [])(), HOECHSTER);
  };

  const probe = neuerIterator();
  if (!probe) return null;
  lasseLos(probe);

  const text = (fn: (raus: Buffer) => number): string => {
    const zeiger = hole(fn);
    if (!zeiger) return '';
    const s = String(koffi.decode(zeiger, win ? 'char16_t' : 'char', -1));
    gibTextFrei(zeiger);
    return s;
  };

  /** Geht alle Ausgänge durch, bis `tu` etwas liefert. Eingänge und abgeschaltete Teile der Karte kommen nicht vor. */
  function suche<T>(tu: (g: { id: string; name: string; keyer: boolean; geraet: Zeiger; ausgang: Zeiger }) => T | undefined): T | undefined {
    return mit<T | undefined>(
      neuerIterator(),
      (it) => {
        for (let nr = 0; ; nr++) {
          const geraet = hole((r) => Iterator.naechstes(it, r));
          if (!geraet) return undefined;
          const ergebnis = mit(
            geraet,
            () => {
              const eigenschaften = mit(
                alsSchnittstelle(geraet, IID.Attribute),
                (a) => ({
                  id: lies((r) => Attribute.zahl(a, KENNUNG, r)),
                  duplex: lies((r) => Attribute.zahl(a, DUPLEX, r)),
                  // Windows schreibt hier 4 Bytes, Linux nur eins. Der Rest bleibt 0.
                  keyer: !!lies((r) => Attribute.schalter(a, EXTERNER_KEYER, r)),
                }),
                { id: null, duplex: null, keyer: false },
              );
              if (eigenschaften.duplex === BigInt(DUPLEX_INAKTIV)) return undefined;
              const name = text((r) => Geraet.anzeigename(geraet, r)) || `DeckLink ${nr + 1}`;
              return mit(alsSchnittstelle(geraet, IID.Ausgang), (ausgang) => tu({ id: String(eigenschaften.id ?? name), name, keyer: eigenschaften.keyer, geraet, ausgang }), undefined);
            },
            undefined,
          );
          if (ergebnis !== undefined) return ergebnis;
        }
      },
      undefined,
    );
  }

  const kann = (ausgang: Zeiger, format: SdiFormat, schalter: number) => !!lies((r) => Ausgang.kann(ausgang, 0, MODI[format].modus, BGRA, KEINE_UMWANDLUNG, schalter, null, r));

  return {
    geraete() {
      const liste: SdiGeraet[] = [];
      suche(({ id, name, keyer, ausgang }) => {
        const formate = SDI_FORMATE.map((f) => f.format);
        liste.push({ id, name, formate: formate.filter((f) => kann(ausgang, f, 0)), formateMaske: keyer ? formate.filter((f) => kann(ausgang, f, MIT_KEYER)) : [] });
        return undefined;
      });
      return liste;
    },

    oeffne(gesucht, format, mitMaske) {
      const gefunden = suche((g) => {
        if (g.id !== gesucht) return undefined;
        if (mitMaske && !g.keyer) throw new Error(MASKE_FEHLT);
        // Eigene Verweise, `suche` gibt seine gleich zurück.
        return { ausgang: alsSchnittstelle(g.geraet, IID.Ausgang)!, keyer: mitMaske ? alsSchnittstelle(g.geraet, IID.Keyer) : null };
      });
      bekommeVorrang();
      if (!gefunden) throw new Error('Der gewählte SDI-Ausgang ist nicht da. Steckt die Karte, und ist der Ausgang in „Blackmagic Desktop Video Setup“ noch gleich eingestellt?');
      const { ausgang, keyer } = gefunden;
      const { breite, hoehe } = SDI_FORMATE.find((f) => f.format === format)!;
      const { modus, dauer, skala } = MODI[format];
      const zeile = breite * 4;
      const laenge = zeile * hoehe;
      const soll = Math.max(2, Math.round((VORLAUF * skala) / (dauer * 1000)));
      const bilder: { bild: Zeiger; speicher: Zeiger }[] = [];
      let an = false;
      let mitTon = false;
      let gestartet = false;
      let geplant = 0;

      const schliesse = () => {
        if (gestartet) Ausgang.stoppe(ausgang, 0, null, skala);
        if (mitTon) Ausgang.tonAus(ausgang);
        if (keyer) Keyer.aus(keyer);
        if (an) Ausgang.aus(ausgang);
        for (const b of bilder.splice(0)) lasseLos(b.bild);
        if (keyer) lasseLos(keyer);
        lasseLos(ausgang);
      };
      try {
        const hr = Ausgang.an(ausgang, modus, 0);
        if (hr >>> 0 === 0x80070005 || (!win && hr >>> 0 === 0x80000009)) throw new Error('Diesen SDI-Ausgang benutzt gerade ein anderes Programm, zum Beispiel OBS oder vMix.');
        pruefe(hr, `Die Karte kann ${SDI_FORMATE.find((f) => f.format === format)!.name} hier nicht ausgeben`);
        an = true;
        // Der Ton läuft immer mit, notfalls als Stille. Ihn später zuzuschalten würde das Bild unterbrechen. Ohne Ton geht es auch.
        mitTon = Ausgang.tonAn(ausgang, TON_RATE, GANZZAHL_32, 2, MIT_ZEITPUNKT) >= 0;
        if (mitMaske) {
          if (!keyer) throw new Error(MASKE_FEHLT);
          pruefe(Keyer.an(keyer, 1), 'Die Karte konnte die Ausgabe von Bild und Maske nicht einschalten');
          pruefe(Keyer.staerke(keyer, 255), 'Die Karte konnte die Maske nicht auf volle Stärke stellen');
        }
        // Ein Bild ist erst frei, wenn die Karte es ausgegeben hat. Mit vier mehr als bereitliegen sollen, ist das sicher vorbei.
        for (let i = 0; i < soll + 4; i++) {
          const bild = hole((r) => Ausgang.neuesBild(ausgang, breite, hoehe, zeile, BGRA, 0, r));
          const speicher = bild && hole((r) => Bild.bytes(bild, r));
          if (bild) bilder.push({ bild, speicher: speicher ?? 0n });
          if (!speicher) throw new Error('Die Karte hat keinen Speicher für die Bilder frei.');
        }
      } catch (e) {
        schliesse();
        throw e;
      }

      const tonBis = (bild: number) => Math.round((bild * dauer * TON_RATE) / skala);
      const ganzzahl = (wert: number) => Math.round(Math.max(-1, Math.min(1, wert)) * 0x7fffffff);
      const gewebt = new Uint8Array(laenge);
      let naechstes = 0;
      const wartend = () => {
        const raus = Buffer.alloc(4);
        pruefe(Ausgang.wartend(ausgang, raus), 'Die Karte antwortet nicht mehr');
        return raus.readUInt32LE();
      };
      return {
        soll,
        wartend,
        plane(erstes, zweites, ton) {
          // Eine falsche Länge ließe die Kopie über das Ende des Speichers hinaus lesen.
          for (const d of [erstes, zweites]) if (d && d.byteLength !== laenge) throw new Error(`Bild mit ${d.byteLength} Bytes passt nicht zu ${breite} × ${hoehe}.`);
          let daten = erstes;
          if (zweites && zweites !== erstes) {
            // Bei 1080i kommt das obere Halbbild (Zeilen 0, 2, 4 …) zuerst.
            for (let y = 0; y < hoehe; y++) gewebt.set((y % 2 ? zweites : erstes).subarray(y * zeile, (y + 1) * zeile), y * zeile);
            daten = gewebt;
          }
          if (gestartet) {
            // Hing der PC länger als der Vorlauf, lief die Uhr der Karte weiter. Dann dort wieder einsteigen, auch wenn noch
            // alte Bilder auf der Karte warten. Sonst bliebe die Ausgabe um die Dauer des Hängers zurück.
            const zeit = lies((r) => Ausgang.zeit(ausgang, skala, r, Buffer.alloc(8)));
            const laeuftGerade = zeit === null ? -1 : Math.floor(Number(zeit) / dauer);
            // Die alten Bilder gibt die Karte womöglich noch aus, das neue kommt erst danach.
            if (geplant <= laeuftGerade) geplant = laeuftGerade + Math.max(2, wartend() + 1);
          }
          const b = bilder[naechstes]!;
          naechstes = (naechstes + 1) % bilder.length;
          kopiere(b.speicher, daten, laenge);
          pruefe(Ausgang.plane(ausgang, b.bild, geplant * dauer, dauer, skala), 'Die Karte nimmt keine Bilder mehr an');
          if (mitTon && ton) {
            // Bei 59,94 Bildern gehören mal 800 und mal 801 Werte zu einem Bild.
            const ab = tonBis(geplant);
            const [links, rechts] = ton(tonBis(geplant + 1) - ab);
            const werte = new Int32Array(links.length * 2);
            links.forEach((w, i) => (werte[2 * i] = ganzzahl(w)));
            rechts.forEach((w, i) => (werte[2 * i + 1] = ganzzahl(w)));
            // Fehlt einmal ein Stück Ton, soll deshalb nicht das Bild abbrechen.
            Ausgang.planeTon(ausgang, werte, links.length, ab, TON_RATE, Buffer.alloc(4));
          }
          geplant++;
          if (!gestartet && geplant === soll) {
            pruefe(Ausgang.starte(ausgang, 0, skala, 1), 'Die Karte konnte die Ausgabe nicht starten');
            gestartet = true;
          }
        },
        schliesse,
      };
    },
  };
}
