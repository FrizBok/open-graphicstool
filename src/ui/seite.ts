// Macht aus einer eigenen HTML-Seite eine Vorlage: sucht Texte und Bilder, die Felder werden können,
// und hängt die Befehle an, mit denen das Grafiktool die Seite steuert.

export interface Fundstelle {
  nr: number;
  art: 'text' | 'bild';
  /** Text auf der Seite oder Dateiname des Bildes. */
  inhalt: string;
  /** Vorschlag für die Beschriftung im Formular. */
  label: string;
}

export interface EigeneSeite {
  doc: Document;
  titel: string;
  fundstellen: Fundstelle[];
}

const NICHT_IN = 'script, style, title, noscript, template, textarea, select, option, svg';
const MARKE = 'data-fundstelle';

/** "headline-main" → "Headline main". Kürzel wie "f0" oder "col-3" sagen nichts und zählen nicht. */
function ausKennung(el: Element | null): string {
  for (const roh of [el?.id, el?.classList[0]]) {
    const t = (roh ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim();
    if (/^[a-zäöü]{3}[a-zäöü0-9 ]*$/i.test(t)) return t[0]!.toUpperCase() + t.slice(1);
  }
  return '';
}

export function leseSeite(html: string): EigeneSeite {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const fundstellen: Fundstelle[] = [];
  const labels = new Set<string>();
  const merke = (el: Element, art: Fundstelle['art'], inhalt: string) => {
    const basis = ausKennung(el) || (art === 'bild' ? 'Bild' : /^H[1-3]$/.test(el.tagName) ? 'Titel' : ausKennung(el.parentElement) || 'Text');
    let label = basis;
    for (let i = 2; labels.has(label.toLowerCase()); i++) label = `${basis} ${i}`;
    labels.add(label.toLowerCase());
    el.setAttribute(MARKE, String(fundstellen.length));
    fundstellen.push({ nr: fundstellen.length, art, inhalt, label });
  };

  const lauf = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const knoten: Node[] = [];
  while (lauf.nextNode()) knoten.push(lauf.currentNode);
  for (const k of knoten) {
    if (k instanceof Text) {
      const eltern = k.parentElement;
      const text = k.data.replace(/\s+/g, ' ').trim();
      if (!text || !eltern || eltern.closest(NICHT_IN)) continue;
      let el: Element = eltern;
      if ([...eltern.childNodes].some((x) => x !== k && (x instanceof Element || !!x.nodeValue?.trim()))) {
        // Neben dem Text steht noch etwas anderes: Er bekommt sein eigenes Element. Leerzeichen am Rand bleiben draußen,
        // sonst klebt der Text am Nachbarn, sobald er sich ändert.
        const [, vorn, , hinten] = /^(\s*)([\s\S]*?)(\s*)$/.exec(k.data)!;
        el = doc.createElement('span');
        k.replaceWith(vorn!, el, hinten!);
        el.append(k.data.trim());
      }
      merke(el, 'text', text);
    } else if ((k as Element).tagName === 'IMG') {
      merke(k as Element, 'bild', decodeURIComponent(((k as Element).getAttribute('src') ?? '').split(/[?#]/)[0]!.split('/').at(-1)!.slice(0, 80)) || 'Bild');
    }
  }
  return { doc, titel: doc.title.trim(), fundstellen };
}

/** Seite für die Vorschau beim Einrichten. `basis` ist die Adresse des Vorlagenordners. */
export function vorschauSeite(seite: EigeneSeite, basis: string): string {
  const doc = seite.doc.cloneNode(true) as Document;
  const b = doc.createElement('base');
  b.href = basis;
  const stil = doc.createElement('style');
  stil.textContent = `[${MARKE}] { cursor: pointer; } .gt-feld { outline: 4px solid #ededee !important; outline-offset: 4px; } .gt-zeigt { outline: 8px solid #ffb020 !important; }`;
  doc.head.prepend(b);
  doc.head.append(stil);
  return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
}

export const fundstelleIn = (doc: Document, nr: number) => doc.querySelector<HTMLElement>(`[${MARKE}="${nr}"]`);
export const fundstelleVon = (ziel: EventTarget | null): number | null => {
  const el = (ziel as Element | null)?.closest?.(`[${MARKE}]`);
  return el ? Number(el.getAttribute(MARKE)) : null;
};

// Läuft in der Vorlage, auch in älteren OBS-Browsern. Eigene Befehle der Seite bleiben erhalten.
const BRUECKE = `
(function () {
  var wurzel = document.documentElement;
  var bilder = {};
  function setze(roh) {
    var daten = typeof roh === 'string' ? JSON.parse(roh || '{}') : roh || {};
    document.querySelectorAll('[data-feld]').forEach(function (el) {
      var id = el.getAttribute('data-feld');
      if (!(id in daten)) return;
      var wert = String(daten[id] == null ? '' : daten[id]);
      if (el.tagName !== 'IMG') { if (el.textContent !== wert) el.textContent = wert; return; }
      if (!(id in bilder)) bilder[id] = el.getAttribute('src');
      el.removeAttribute('srcset');
      el.src = wert || bilder[id];
    });
  }
  window.addEventListener('load', function () {
    var eigenes = {};
    ['update', 'play', 'stop', 'next', 'sofort'].forEach(function (b) { if (typeof window[b] === 'function') eigenes[b] = window[b]; });
    function an(ohne) {
      wurzel.classList.toggle('gt-ohne-animation', ohne);
      wurzel.offsetWidth;
      wurzel.classList.add('gt-an');
      wurzel.offsetWidth;
      if (ohne) setTimeout(function () { wurzel.classList.remove('gt-ohne-animation'); }, 50);
    }
    window.update = function (d) { setze(d); if (eigenes.update) return eigenes.update(d); };
    window.play = function () { an(!!eigenes.play); if (eigenes.play) return eigenes.play(); };
    window.stop = function () { if (eigenes.stop) return eigenes.stop(); wurzel.classList.remove('gt-an'); };
    if (!eigenes.next) window.next = function () {};
    if (eigenes.sofort) window.sofort = function () { an(true); return eigenes.sofort(); };
    else if (!eigenes.play) window.sofort = function () { an(true); };
  });
})();
`;
const BRUECKEN_STIL = `
  html { opacity: 0; transition: opacity .4s ease-in; }
  html.gt-an { opacity: 1; transition: opacity .4s ease-out; }
  html.gt-ohne-animation { transition: none; }`;

/** Die fertige index.html: Fundstellen, die Felder werden sollen, bekommen ihre Kennung. */
export function fertigeSeite(seite: EigeneSeite, felder: { nr: number; id: string }[], ohneHintergrund: boolean): string {
  const doc = seite.doc.cloneNode(true) as Document;
  doc.querySelectorAll('[data-grafiktool]').forEach((el) => el.remove());
  for (const f of felder) fundstelleIn(doc, f.nr)?.setAttribute('data-feld', f.id);
  doc.querySelectorAll(`[${MARKE}]`).forEach((el) => el.removeAttribute(MARKE));
  const stil = doc.createElement('style');
  stil.setAttribute('data-grafiktool', '');
  stil.textContent = BRUECKEN_STIL + (ohneHintergrund ? '\n  html, body { background: transparent !important; }' : '') + '\n';
  doc.head.append(stil);
  const skript = doc.createElement('script');
  skript.setAttribute('data-grafiktool', '');
  skript.textContent = BRUECKE;
  doc.body.append(skript);
  return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML + '\n';
}

/** Kennung für ein Feld: "Name der Ärztin" → "name_der_aerztin". */
export function feldKennung(label: string, vergeben: Set<string>): string {
  const umlaute: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
  const roh = label.toLowerCase().replace(/[äöüß]/g, (z) => umlaute[z]!).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  const basis = /^[a-z]/.test(roh) ? roh : `feld_${roh}`.replace(/_$/, '');
  let id = basis;
  for (let i = 2; vergeben.has(id); i++) id = `${basis}_${i}`;
  vergeben.add(id);
  return id;
}
