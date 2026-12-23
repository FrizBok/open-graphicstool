// Seite einer MAZ. Sie läuft wie jede Vorlage in einem Rahmen der Ausgabeseite oder im Vorschaubild.
// Wo das Video gerade steht, sagt der Kern (MazStand). Die Seite hält ihr Video an dieser Stelle, dadurch laufen
// Bild, Maske, Tonfenster und OBS gleich, und nach einem Neuladen geht es an der richtigen Stelle weiter.

import { mazPosition } from '../kern/maz.ts';
import type { MazDaten } from './daten.ts';

/** Ab dieser Abweichung springt das Video, darunter läuft es kurz etwas schneller oder langsamer. */
const SPRUNG = 0.4;
/** Dauert ein Sprung länger, in Sekunden, gilt das Video auf diesem PC als schwer. Ein 4K-Video in OBS braucht dafür mehrere
 *  Sekunden, in denen kein Ton kommt. Dann springt die Seite nur noch nach, wenn es sich lohnt. */
const SCHWER = 0.25;
const BLENDE = 500;
/** Folgen im angehaltenen Video zwei Sprünge zu dicht aufeinander, bleibt in Chromium das alte Bild stehen. */
const RUHE = 80;

const wurzel = document.getElementById('wurzel') as HTMLDivElement;

/** Das Tonfenster zeigt nichts, dort spart sich der PC das Bild. */
function nurTon(): boolean {
  try {
    return new URLSearchParams(parent.location.search).get('fenster') === 'ton';
  } catch {
    return false;
  }
}
const film: HTMLMediaElement = nurTon() ? new Audio() : document.createElement('video');
film.preload = 'auto';
if (film instanceof HTMLVideoElement) film.playsInline = true;
wurzel.appendChild(film);

let daten: MazDaten = { video: '', uebergang: 'schnitt', lautstaerke: 100, schleife: false, transparent: false, stand: null };
/** Von play() bis stop(). */
let gewuenscht = false;
let vorbei = false;
let gestartet = false;
/** So viel Zeit braucht ein Sprung auf diesem PC, in Sekunden. */
let anlauf = 0.05;
let gesprungen = 0;
/** So lange hat der letzte Sprung gedauert, vor dem ersten das Laden. In Sekunden, sinkt nur langsam. */
let sprungdauer = 0;
let geladenAb = 0;
/** Der Kern hat eine neue Stelle vorgegeben. Dorthin springt das Video immer. */
let neueStelle = false;
/** So oft darf das Video nach dem Start oder Einsteigen noch genau nachspringen. Danach fiele es im Ton auf. */
let nachspruenge = 0;
/** Ab dieser Abweichung lohnt sich das, in Sekunden. */
let genauAb = 0;
let losgelaufen = 0;
/** Wann der letzte Sprung fertig war. */
let angekommen = -Infinity;
let nachfassen = 0;
let wecker: ReturnType<typeof setTimeout> | undefined;

film.addEventListener('error', () => {
  if (daten.video) reportError(new Error('Das Video lässt sich hier nicht abspielen. Speichere es bitte als MP4 (H.264 mit AAC-Ton).'));
});

function starte(): void {
  film.play().catch((e: Error) => {
    // Ein normaler Browser erlaubt Ton erst nach einem Klick. OBS, vMix und das Programm selbst erlauben ihn immer.
    if (e.name !== 'NotAllowedError') return;
    film.muted = true;
    film.play().catch(() => {});
  });
}

/** Springt im laufenden Video und rechnet ein, dass es inzwischen weitergeht. */
function steigeEin(ziel: number, laenge: number): void {
  const z = ziel + anlauf;
  springe(daten.schleife ? z % laenge : Math.min(laenge, z));
}

function springe(ziel: number): void {
  film.playbackRate = 1;
  gesprungen = performance.now();
  film.currentTime = ziel;
}

/** Ab dieser Abweichung lohnt sich ein Sprung, den niemand verlangt hat. */
function geduld(): number {
  return sprungdauer > SCHWER ? Math.max(SPRUNG, 2 * sprungdauer) : SPRUNG;
}

/** Bringt das Video an die Stelle, die der Kern vorgibt. Läuft mehrmals pro Sekunde. */
function regle(): void {
  const { stand, schleife } = daten;
  if (!stand || vorbei || film.readyState < 1) return;
  const laenge = Number.isFinite(film.duration) ? film.duration : stand.dauer / 1000;
  const jetzt = Date.now();

  if (stand.start === null) {
    if (!film.paused) film.pause();
    const ziel = Math.min(stand.position / 1000, Math.max(0, laenge - 0.04));
    const seit = performance.now() - angekommen;
    if (!film.seeking && seit > RUHE) {
      if (Math.abs(film.currentTime - ziel) > 0.03) {
        springe(ziel);
        nachfassen = 1;
      } else if (nachfassen && seit > RUHE * nachfassen ** 2) {
        // Dasselbe Bild noch einmal holen, damit es sicher auch gezeichnet wird. Mehrmals mit wachsendem Abstand, denn auf
        // langsamen PCs kommt auch das erste Nachfassen zu früh. Der Browser meldet das alte Bild nicht als Fehler.
        springe(ziel + 0.002 * (nachfassen % 2));
        nachfassen = nachfassen < 4 ? nachfassen + 1 : 0;
      }
    }
    return zeige();
  }
  if (jetzt < stand.start) {
    // Gleich geht es los. Bis dahin steht das erste Bild bereit.
    if (!film.paused) film.pause();
    if (!film.seeking && film.currentTime > 0) springe(0);
    clearTimeout(wecker);
    wecker = setTimeout(regle, stand.start - jetzt);
    return;
  }
  const ziel = mazPosition(stand, schleife, jetzt) / 1000;
  if (!schleife && ziel >= laenge - 0.1) {
    // Die letzten Bilder laufen einfach aus. Wer hier erst einsteigt, sieht das letzte Bild.
    if (film.paused && !film.ended) springe(Math.max(0, laenge - 0.04));
    return zeige();
  }
  const schwer = sprungdauer > SCHWER;
  let ab = ziel - film.currentTime;
  if (schleife) ab -= Math.round(ab / laenge) * laenge;
  if (neueStelle && !film.paused) {
    neueStelle = false;
    if (Math.abs(ab) > SPRUNG) {
      nachspruenge = 2;
      genauAb = 0.06;
      return steigeEin(ziel, laenge);
    }
  }
  if (film.seeking) return;
  if (film.paused) {
    neueStelle = false;
    if (Math.abs(film.currentTime - ziel) > (schwer ? geduld() : 0.1)) {
      steigeEin(ziel, laenge);
      nachspruenge = 2;
      genauAb = 0.06;
    } else {
      // Auf langsamen PCs hängt ein Video beim Start. Hörbar würde es das nur über viele Sekunden aufholen.
      nachspruenge = 2;
      genauAb = 0.12;
      gesprungen = 0;
    }
    losgelaufen = performance.now();
    starte();
    return zeige();
  }
  zeige();

  // Nach einem Sprung kurz abwarten, dann daraus lernen, wie lange er gedauert hat.
  if (gesprungen) {
    if (performance.now() - Math.max(gesprungen, schwer ? angekommen : 0) < 250) return;
    gesprungen = 0;
    anlauf = Math.min(3, Math.max(0, anlauf + ab));
  }
  const genau = !schwer && nachspruenge > 0 && Math.abs(ab) > genauAb;
  // Kommt ein PC mit dem Video nicht nach, hilft auch Springen nicht. Dann soll wenigstens lange Ton zu hören sein.
  const erholt = !schwer || performance.now() - angekommen > sprungdauer * 10_000;
  if (genau || (erholt && Math.abs(ab) > geduld())) {
    nachspruenge = genau ? nachspruenge - 1 : 2;
    genauAb = 0.06;
    return steigeEin(ziel, laenge);
  }
  if (performance.now() - losgelaufen > 800) nachspruenge = 0;
  // Hörbaren Ton nur sanft nachziehen, stumme Bilder zügig.
  const still = film.muted;
  const grenze = film.playbackRate === 1 ? (still ? 0.03 : 0.045) : 0.01;
  const hoechstens = still ? 0.5 : 0.04;
  const rate = Math.abs(ab) < grenze ? 1 : 1 + Math.max(-hoechstens, Math.min(hoechstens, ab * (still ? 4 : 0.8)));
  if (Math.abs(film.playbackRate - rate) > 0.001) film.playbackRate = rate;
}

/** Zeigt das Bild, sobald eines da ist. Die Ausgabeseite nimmt erst danach die vorige Grafik weg. */
function zeige(): void {
  if (!gewuenscht || gestartet || film.readyState < 2 || film.seeking) return;
  gestartet = true;
  wurzel.classList.add('an');
  dispatchEvent(new Event('maz-zu-sehen'));
}

/** Vorschaubild: ein Bild kurz nach dem Anfang, denn das erste ist oft schwarz. */
function standbild(): void {
  if (daten.stand || film.readyState < 1 || !(film instanceof HTMLVideoElement)) return;
  const ziel = Math.min(2, film.duration * 0.2 || 0);
  if (Math.abs(film.currentTime - ziel) > 0.05) film.currentTime = ziel;
  else if (film.readyState >= 2 && !film.seeking) {
    // Nur das Bild behalten und das Video schließen. Ein Browser hält höchstens sechs Dateien gleichzeitig offen, bei
    // vielen MAZen in der Liste käme sonst nichts anderes mehr durch.
    const bild = document.createElement('canvas');
    bild.width = Math.min(640, film.videoWidth);
    bild.height = Math.round((bild.width * film.videoHeight) / film.videoWidth);
    bild.getContext('2d')!.drawImage(film, 0, 0, bild.width, bild.height);
    wurzel.querySelector('canvas')?.remove();
    wurzel.appendChild(bild);
    film.removeAttribute('src');
    film.load();
  }
}

const fenster = window as unknown as Record<'update' | 'play' | 'sofort' | 'stop' | 'next', (json: string) => void>;

fenster.update = (json) => {
  const alt = daten.video;
  const vorher = daten.stand?.start;
  daten = { ...daten, ...(JSON.parse(json || '{}') as Partial<MazDaten>) };
  // Die Uhren zweier PCs gleichen sich laufend um ein paar Millisekunden an, das ist keine neue Stelle.
  if (daten.stand && Math.abs((daten.stand.start ?? 0) - (vorher ?? 0)) > 100) neueStelle = true;
  film.volume = Math.min(1, Math.max(0, daten.lautstaerke / 100));
  film.loop = daten.schleife;
  if (!daten.stand) {
    film.muted = true;
    film.preload = 'metadata';
  }
  wurzel.classList.toggle('deckend', !!daten.video && !daten.transparent);
  if (daten.video !== alt) {
    wurzel.querySelector('canvas')?.remove();
    sprungdauer = 0;
    geladenAb = performance.now();
    if (daten.video) film.src = daten.video;
    else {
      film.removeAttribute('src');
      film.load();
    }
  }
  standbild();
  regle();
};

fenster.play = () => {
  gewuenscht = true;
  wurzel.classList.toggle('weich', daten.uebergang === 'weich');
  if (!daten.stand) wurzel.classList.add('an');
  regle();
};
fenster.sofort = () => {
  gewuenscht = true;
  wurzel.classList.remove('weich');
  if (!daten.stand) wurzel.classList.add('an');
  regle();
};
fenster.next = () => {};
fenster.stop = () => {
  gewuenscht = false;
  vorbei = true;
  clearTimeout(wecker);
  const weich = daten.uebergang === 'weich';
  wurzel.classList.toggle('weich', weich);
  wurzel.classList.remove('an');
  if (!weich) return film.pause();
  const anfang = performance.now();
  const laut = film.volume;
  const leiser = setInterval(() => {
    const rest = 1 - (performance.now() - anfang) / BLENDE;
    film.volume = laut * Math.max(0, rest);
    if (rest > 0) return;
    clearInterval(leiser);
    film.pause();
  }, 20);
};

film.addEventListener('loadeddata', () => (sprungdauer = (performance.now() - geladenAb) / 1000));
film.addEventListener('seeked', () => {
  angekommen = performance.now();
  if (gesprungen) sprungdauer = Math.max((angekommen - gesprungen) / 1000, sprungdauer / 2);
});
for (const art of ['loadedmetadata', 'loadeddata', 'seeked', 'canplay']) film.addEventListener(art, () => (standbild(), regle()));
setInterval(regle, 100);
