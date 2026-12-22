// Dialog für eine eigene HTML-Seite: Welche Texte und Bilder sollen sich ändern lassen?

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Buehne, EBENEN_WAHL } from './buehne.tsx';
import { Dialog } from './dialoge.tsx';
import { useDienste } from './dienste.ts';
import { feldKennung, fertigeSeite, fundstelleIn, fundstelleVon, leseSeite, vorschauSeite, type EigeneSeite } from './seite.ts';
import { aendern } from './verbindung.ts';

/** Mehr Texte als diese sind selten alle gemeint. Dann ist am Anfang nichts angehakt. */
const ALLE_BIS = 8;

export function Einrichten({ id, onZu, onFertig }: { id: string; onZu: () => void; onFertig: (id: string) => void }) {
  const { produktion } = useDienste();
  const basis = `/p/${encodeURIComponent(produktion.id)}/vorlagen/${encodeURIComponent(id)}/`;
  const [seite, setSeite] = useState<EigeneSeite | null>(null);
  const [name, setName] = useState('');
  const [ebene, setEbene] = useState(2);
  const [breite, setBreite] = useState(produktion.aufloesung.breite);
  const [hoehe, setHoehe] = useState(produktion.aufloesung.hoehe);
  const [an, setAn] = useState<Set<number>>(new Set());
  const [labels, setLabels] = useState<Record<number, string>>({});
  const [zeigt, setZeigt] = useState<number | null>(null);
  const [hintergrund, setHintergrund] = useState(false);
  const [ohneHintergrund, setOhneHintergrund] = useState(false);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const rahmen = useRef<HTMLIFrameElement>(null);
  const [geladen, setGeladen] = useState(0);

  useEffect(() => {
    fetch(`${basis}index.html`)
      .then(async (r) => {
        if (!r.ok) throw new Error('Die HTML-Seite lässt sich nicht lesen.');
        const s = leseSeite(await r.text());
        setSeite(s);
        setName(s.titel || id);
        setLabels(Object.fromEntries(s.fundstellen.map((f) => [f.nr, f.label])));
        if (s.fundstellen.length <= ALLE_BIS) setAn(new Set(s.fundstellen.map((f) => f.nr)));
      })
      .catch((e: Error) => setFehler(e.message));
  }, []);

  const html = useMemo(() => seite && vorschauSeite(seite, new URL(basis, location.href).href), [seite]);
  const schalte = (nr: number) =>
    setAn((alt) => {
      const neu = new Set(alt);
      if (!neu.delete(nr)) neu.add(nr);
      return neu;
    });

  const beimLaden = () => {
    const f = rahmen.current?.contentWindow as (Window & Partial<Record<'play' | 'sofort', () => unknown>>) | null | undefined;
    if (!f) return;
    // Viele Seiten sind unsichtbar, bis sie eingeblendet werden.
    try {
      (f.sofort ?? f.play)?.call(f);
    } catch {
      // Die Seite braucht vielleicht erst ihre Daten. Dann bleibt das Bild so, wie sie startet.
    }
    f.document.addEventListener(
      'click',
      (ev) => {
        ev.preventDefault();
        const nr = fundstelleVon(ev.target);
        if (nr !== null) schalte(nr);
      },
      true,
    );
    const deckt = (el: Element) => !/^(transparent|rgba\(.*, 0\))$/.test(f.getComputedStyle(el).backgroundColor) || f.getComputedStyle(el).backgroundImage !== 'none';
    setHintergrund(deckt(f.document.documentElement) || deckt(f.document.body));
    setGeladen((n) => n + 1);
  };
  useEffect(() => {
    const doc = rahmen.current?.contentDocument;
    if (!doc || !seite) return;
    for (const f of seite.fundstellen) {
      const el = fundstelleIn(doc, f.nr);
      el?.classList.toggle('gt-feld', an.has(f.nr));
      el?.classList.toggle('gt-zeigt', zeigt === f.nr);
    }
    for (const el of [doc.documentElement, doc.body]) el?.style.setProperty('background', ohneHintergrund ? 'transparent' : '', 'important');
  }, [an, zeigt, geladen, ohneHintergrund]);

  const speichere = async (e: Event) => {
    e.preventDefault();
    if (!seite) return;
    if (!name.trim()) return setFehler('Bitte einen Namen eingeben.');
    setFehler('');
    setLaeuft(true);
    const vergeben = new Set<string>();
    const felder = seite.fundstellen
      .filter((f) => an.has(f.nr))
      .map((f) => {
        const label = labels[f.nr]?.trim() || f.label;
        return { nr: f.nr, id: feldKennung(label, vergeben), typ: f.art, label: f.art === 'bild' ? `${label} (leer = wie im Original)` : label, beispiel: f.art === 'bild' ? '' : f.inhalt };
      });
    const beschreibung = {
      format: 1,
      name: name.trim(),
      ebene,
      aufloesung: { breite, hoehe },
      ausblendDauer: 800,
      felder: felder.map(({ nr: _, ...f }) => f),
    };
    try {
      await aendern(`/api/vorlagen/${encodeURIComponent(id)}`, { beschreibung, html: fertigeSeite(seite, felder, ohneHintergrund) });
      onFertig(id);
    } catch (err) {
      setFehler((err as Error).message);
      setLaeuft(false);
    }
  };

  return (
    <Dialog titel="Was soll sich ändern lassen?" zu="Später" breit onZu={onZu}>
      {!seite && <p role="status">{fehler || 'Die Seite wird gelesen …'}</p>}
      {seite && (
        <form class="tabelle" onSubmit={(e) => void speichere(e)}>
          <div class="innen">
            <div class="feld">
              <label for="e-name">Name der Vorlage</label>
              <input id="e-name" type="text" maxLength={100} value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </div>
            <div class="feld">
              <label for="e-ebene">Was ist es?</label>
              <select id="e-ebene" value={String(ebene)} onChange={(e) => setEbene(Number(e.currentTarget.value))}>
                {EBENEN_WAHL.map(([n, text]) => (
                  <option key={n} value={String(n)}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
            {hintergrund && (
              <label class="haken">
                <input type="checkbox" checked={ohneHintergrund} onChange={(e) => setOhneHintergrund(e.currentTarget.checked)} />
                Hintergrund der Seite weglassen, damit das Kamerabild zu sehen ist
              </label>
            )}
            <h3>Texte und Bilder</h3>
            {seite.fundstellen.length === 0 && <p class="leise">Auf der Seite steht kein Text und kein Bild. Sie lässt sich trotzdem als feste Grafik benutzen.</p>}
            <div class="fundstellen">
              {seite.fundstellen.map((f) => (
                <div key={f.nr} onMouseEnter={() => setZeigt(f.nr)} onMouseLeave={() => setZeigt(null)}>
                  <label class="haken">
                    <input type="checkbox" checked={an.has(f.nr)} onChange={() => schalte(f.nr)} />
                    <span class="n">{f.art === 'bild' ? `Bild: ${f.inhalt}` : f.inhalt}</span>
                  </label>
                  {an.has(f.nr) && (
                    <span class="feld">
                      <input type="text" aria-label={`Beschriftung für „${f.inhalt}“`} maxLength={60} value={labels[f.nr]} onFocus={() => setZeigt(f.nr)} onInput={(e) => setLabels({ ...labels, [f.nr]: e.currentTarget.value })} />
                    </span>
                  )}
                </div>
              ))}
            </div>
            <details>
              <summary>Maß der Seite</summary>
              <div class="nebeneinander">
                {([['Breite', breite, setBreite], ['Höhe', hoehe, setHoehe]] as const).map(([text, wert, setze]) => (
                  <label class="feld" key={text}>
                    {text}
                    <input type="number" min={16} max={8192} value={wert} onChange={(e) => setze(Number(e.currentTarget.value) || wert)} />
                  </label>
                ))}
              </div>
            </details>
          </div>
          <div class="innen">
            <Buehne breite={breite} hoehe={hoehe}>
              <iframe ref={rahmen} srcdoc={html!} title="Vorschau der Seite" scrolling="no" onLoad={beimLaden} style={{ width: '100%', height: '100%' }} />
            </Buehne>
            <p class="leise">Umrandetes lässt sich später ändern. Du kannst Texte und Bilder auch direkt im Bild anklicken.</p>
            {fehler && <p role="alert">{fehler}</p>}
            <div class="nebeneinander knoepfe">
              <button class="knopf haupt" disabled={laeuft}>
                Vorlage speichern
              </button>
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}
