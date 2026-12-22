import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TON_RATE, Tonpuffer, tonVorrat } from '../../src/main/tonpuffer.ts';

const VORRAT = 1920;
/** Fortlaufender Ton, 1 kHz, rechts halb so laut. */
const PERIODE = Array.from({ length: 48 }, (_, i) => Math.sin((2 * Math.PI * i) / 48));
const welle = (ab: number, anzahl: number, faktor = 0.5) => {
  const w = new Float32Array(anzahl);
  for (let i = 0; i < anzahl; i++) w[i] = faktor * PERIODE[(ab + i) % 48]!;
  return w;
};

test('Stille, bis genug Ton da ist, danach jeder Wert unverändert', () => {
  const p = new Tonpuffer(VORRAT);
  p.nimm(welle(0, 960), welle(0, 960, 0.25));
  assert.ok(p.hole(960)[0].every((w) => w === 0));
  p.nimm(welle(960, 960), welle(960, 960, 0.25));
  for (let b = 0; b < 20; b++) {
    const [links, rechts] = p.hole(960);
    assert.deepEqual(links, welle(b * 960, 960));
    assert.deepEqual(rechts, welle(b * 960, 960, 0.25));
    p.nimm(welle((b + 2) * 960, 960), welle((b + 2) * 960, 960, 0.25));
  }
});

for (const [name, abweichung] of [['schneller', 1.0003], ['langsamer', 0.9997]] as const) {
  test(`zehn Minuten: Geht die Uhr des PCs ${name} als die der Karte, bleibt der Ton beim Bild und knackt nicht`, () => {
    const p = new Tonpuffer(VORRAT);
    let rein = 0;
    let raus = 0;
    let letzter = 0;
    let groessterSchritt = 0;
    for (let bild = 0; bild < 10 * 60 * 50; bild++) {
      // Der Ton kommt in Stücken zu 10 ms.
      const soll = VORRAT + 480 + bild * 960 * abweichung;
      while (rein + 480 <= soll) {
        p.nimm(welle(rein, 480), welle(rein, 480));
        rein += 480;
      }
      const [links] = p.hole(960);
      raus += 960;
      if (bild < 5) {
        letzter = links.at(-1)!;
        continue;
      }
      for (const w of links) {
        groessterSchritt = Math.max(groessterSchritt, Math.abs(w - letzter));
        letzter = w;
      }
      assert.ok(Math.abs(p.wartend + 960 - VORRAT) < TON_RATE * 0.02, `Bild ${bild}: ${p.wartend} Werte im Puffer`);
    }
    // Steiler als die Welle selbst wird es nirgends (0,5 × 2π × 1000 ÷ 48000).
    assert.ok(groessterSchritt < 0.0665, `größter Schritt ${groessterSchritt}`);
    assert.ok(Math.abs(rein - raus) > TON_RATE * 0.13, 'ohne Angleichen lägen Bild und Ton über 130 ms auseinander');
  });
}

test('nach einem Hänger geht es mit dem aktuellen Ton weiter', () => {
  const p = new Tonpuffer(VORRAT);
  p.nimm(welle(0, 1920), welle(0, 1920));
  p.hole(960);
  assert.ok(p.hole(960)[0].every((w) => w === 0), 'nichts nachgekommen: Stille statt Knacken');
  // Eine halbe Sekunde kommt auf einmal.
  p.nimm(welle(1920, 24000), welle(1920, 24000));
  assert.deepEqual(p.hole(960)[0], welle(1920 + 24000 - VORRAT, 960));
  p.leere();
  assert.ok(p.hole(960)[0].every((w) => w === 0));
});

test('warten die Bilder länger, folgt der Ton sanft nach', () => {
  assert.equal(tonVorrat(20), 3840);
  const p = new Tonpuffer(VORRAT);
  p.nimm(welle(0, VORRAT), welle(0, VORRAT));
  let rein = VORRAT;
  let letzter = 0;
  for (let bild = 0; bild < 20 * 50; bild++) {
    if (bild === 50) p.vorrat = VORRAT + 960;
    const [links] = p.hole(960);
    for (const w of links) {
      assert.ok(Math.abs(w - letzter) < 0.0665, `Bild ${bild}: Sprung von ${letzter} auf ${w}`);
      letzter = w;
    }
    p.nimm(welle(rein, 960), welle(rein, 960));
    rein += 960;
  }
  assert.ok(Math.abs(p.wartend - (VORRAT + 960)) < TON_RATE * 0.002, `${p.wartend} Werte im Puffer`);
});
