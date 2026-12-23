'use strict';
// Befehle des Grafiktools: update(daten), play(), stop(), next(), sofort().
const $ = (id) => document.getElementById(id);
const wurzel = $('wurzel');
let daten = {};
let soll = false;
const schriften = Promise.all(['700 60px Archivo', '600 40px Archivo', '400 32px Archivo', '600 40px "JetBrains Mono"', '500 28px "JetBrains Mono"'].map((f) => document.fonts.load(f, 'aĐł'))).catch(() => {});

/** Lange Texte erst schmaler, dann kleiner setzen. Danach greift das Auslassungszeichen. */
function passeEin(el, gross, klein) {
  const passt = () => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1;
  el.style.fontStretch = '';
  el.style.fontSize = gross + 'px';
  for (const b of ['87%', '75%']) {
    if (passt()) return;
    el.style.fontStretch = b;
  }
  for (let g = gross; g > klein && !passt(); ) el.style.fontSize = --g + 'px';
}
function setze(id, text, gross, klein) {
  const el = $(id);
  const t = String(text === undefined || text === null ? '' : text).trim();
  if (el.textContent !== t) el.textContent = t;
  el.classList.toggle('leer', !t);
  if (gross) passeEin(el, gross, klein);
}
/** Setzt eine Zahl und lässt sie kurz springen, wenn sie sich auf Sendung ändert. */
function setzeZahl(id, wert) {
  const el = $(id);
  const t = String(wert === undefined || wert === '' ? 0 : wert);
  if (el.textContent === t) return;
  const erste = !el.textContent;
  el.textContent = t;
  el.classList.remove('neu');
  if (erste || !wurzel.classList.contains('an')) return;
  el.offsetWidth;
  el.classList.add('neu');
}
const istFarbe = (f) => /^#[0-9a-f]{6}$/i.test(f || '');
function schriftAuf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
  return .2126 * r + .7152 * g + .0722 * b > .18 ? '#14110c' : '#ffffff';
}
const zeilen = (t) => String(t || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const minuten = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

function zeichneAlles() {
  if (istFarbe(daten.farbe)) document.body.style.setProperty('--farbe', daten.farbe);
  if (istFarbe(daten.akzent)) {
    document.body.style.setProperty('--akzent', daten.akzent);
    document.body.style.setProperty('--auf-akzent', schriftAuf(daten.akzent));
  }
  zeichne();
}
window.update = function (d) {
  daten = Object.assign({}, daten, typeof d === 'string' ? JSON.parse(d || '{}') : d);
  zeichneAlles();
};
window.play = async function () {
  soll = true;
  await schriften;
  if (!soll) return;
  zeichneAlles();
  wurzel.offsetWidth;
  wurzel.classList.add('an');
};
window.stop = function () {
  soll = false;
  wurzel.classList.remove('an');
};
window.next = function () {};
window.sofort = function () {
  soll = true;
  wurzel.classList.add('ohne-animation', 'an');
  wurzel.offsetWidth;
  wurzel.classList.remove('ohne-animation');
  schriften.then(zeichneAlles);
};
