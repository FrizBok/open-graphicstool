// Kleiner NDI-Empfänger für den Test, läuft als eigener Prozess: node ndi-empfaenger.ts <Bibliothek> <Adresse> <Sekunden> <x,y> …
// Gibt je Sekunde eine Zeile JSON aus: Bilder, Größe und die Farben [Blau, Grün, Rot, Deckkraft] an den Punkten.
// Mit „ton“ statt der Punkte stattdessen eine Zeile je Bild (Helligkeit der Mitte) und je Tonstück, mit den Zeiten des Senders in Sekunden.
import koffi from 'koffi';

const [bibliothek, adresse, sekunden, ...punkte] = process.argv.slice(2);
const lib = koffi.load(bibliothek!);
koffi.struct('Quelle', { name: 'const char*', adresse: 'const char*' });
koffi.struct('Empfang', { quelle: 'Quelle', farbe: 'int', bandbreite: 'int', halbbilder: 'bool', name: 'const char*' });
koffi.struct('Video', { breite: 'int', hoehe: 'int', format: 'uint32', rateN: 'int', rateD: 'int', seite: 'float', halb: 'int', timecode: 'int64', daten: 'void*', zeile: 'int', meta: 'const char*', zeit: 'int64' });
const erstelle = lib.func('void* NDIlib_recv_create_v3(Empfang*)');
const hole = lib.func('int NDIlib_recv_capture_v2(void*, _Out_ Video*, void*, void*, uint32)');
koffi.struct('Ton', { rate: 'int', kanaele: 'int', anzahl: 'int', timecode: 'int64', format: 'uint32', daten: 'void*', abstand: 'int', meta: 'const char*', zeit: 'int64' });
const holeBeides = lib.func('int NDIlib_recv_capture_v3(void*, _Out_ Video*, _Out_ Ton*, void*, uint32)');
const gibTonFrei = lib.func('void NDIlib_recv_free_audio_v3(void*, Ton*)');
const gibFrei = lib.func('void NDIlib_recv_free_video_v2(void*, Video*)');
lib.func('bool NDIlib_initialize()')();

const r: unknown = erstelle({ quelle: { name: null, adresse }, farbe: 0, bandbreite: 100, halbbilder: false, name: 'Test' });
const ende = Date.now() + Number(sekunden) * 1000;

if (punkte[0] === 'ton') {
  while (Date.now() < ende) {
    const v = {} as { breite: number; hoehe: number; zeile: number; daten: unknown; zeit: number | bigint };
    const t = {} as { rate: number; kanaele: number; anzahl: number; abstand: number; daten: unknown; zeit: number | bigint };
    const art = holeBeides(r, v, t, null, 200);
    if (art === 1) {
      const mitte = koffi.decode(v.daten as never, (v.hoehe >> 1) * v.zeile + (v.breite >> 1) * 4, koffi.array('uint8', 4)) as Uint8Array;
      console.log(JSON.stringify({ bild: Number(v.zeit) / 1e7, hell: mitte[1] }));
      gibFrei(r, v);
    } else if (art === 2) {
      const [links, rechts] = [0, 1].map((k) => koffi.decode(t.daten as never, k * t.abstand, koffi.array('float', t.anzahl)) as Float32Array) as [Float32Array, Float32Array];
      const spitze = (w: Float32Array) => w.reduce((s, x) => Math.max(s, Math.abs(x)), 0);
      const laut = [...links.keys()].filter((i) => Math.abs(links[i]!) > 0.1);
      console.log(JSON.stringify({ ton: Number(t.zeit) / 1e7, rate: t.rate, kanaele: t.kanaele, anzahl: t.anzahl, links: spitze(links), rechts: spitze(rechts), ab: laut[0] ?? -1, bis: laut.at(-1) ?? -1 }));
      gibTonFrei(r, t);
    }
  }
  process.exit(0);
}

let bilder = 0;
let seit = 0;
while (Date.now() < ende) {
  const v = {} as { breite: number; hoehe: number; rateN: number; rateD: number; zeile: number; daten: unknown };
  if (hole(r, v, null, null, 200) !== 1) continue;
  if (!seit) seit = Date.now();
  bilder++;
  if (Date.now() - seit >= 1000) {
    const farben = punkte.map((p) => {
      const [x, y] = p.split(',').map(Number) as [number, number];
      return [...(koffi.decode(v.daten as never, y * v.zeile + x * 4, koffi.array('uint8', 4)) as Uint8Array)];
    });
    console.log(JSON.stringify({ proSekunde: (bilder * 1000) / (Date.now() - seit), breite: v.breite, hoehe: v.hoehe, rate: v.rateN / v.rateD, farben }));
    bilder = 0;
    seit = Date.now();
  }
  gibFrei(r, v);
}
process.exit(0);
