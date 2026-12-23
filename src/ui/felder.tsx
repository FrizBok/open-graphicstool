// Eingabefelder für den Inhalt einer Grafik.

import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { Feld, Felddaten, Feldwert, Spielwert, Uhrwert, Vorlage } from '../kern/typen.ts';
import { istSpielwert } from '../kern/spieluhr.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { formular, kurzesLabel } from './formular.ts';
import { uhrzeitIn } from './helfer.ts';
import { VideoFeld } from './maz.tsx';
import { WerbeFeld } from './werbung.tsx';

export const BILD_ARTEN = '.png,.jpg,.jpeg,.svg,.webp,.gif,.avif';

/** Neue Einstellung für eine Uhr: Uhrzeit oder Dauer in Sekunden. */
export type UhrEinstellung = { uhrzeit: string } | { dauer: number };

/** Textfeld, das seinen Wert erst beim Verlassen oder mit der Eingabetaste weitergibt. */
export function Kommit({ wert, onFertig, ...rest }: { wert: string; onFertig: (w: string) => void } & Omit<JSX.IntrinsicElements['input'], 'value' | 'onInput' | 'onChange' | 'onBlur'>) {
  const [entwurf, setEntwurf] = useState<string | null>(null);
  return (
    <input
      {...rest}
      value={entwurf ?? wert}
      onInput={(e) => setEntwurf(e.currentTarget.value)}
      onChange={(e) => e.currentTarget.value !== wert && onFertig(e.currentTarget.value)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={() => setEntwurf(null)}
    />
  );
}

function UhrFeld({ id, uhr, onUhr }: { id: string; uhr: Uhrwert; onUhr: (w: UhrEinstellung) => void }) {
  const { versatz } = useDienste();
  const jetzt = useJetzt(versatz);
  const minuten = Math.floor(uhr.dauer / 60);
  const sekunden = Math.round(uhr.dauer % 60);
  const zahl = (t: string) => Math.max(0, Math.round(Number(t) || 0));
  return (
    <>
      <div class="uhrfeld">
        {uhr.modus === 'uhrzeit' ? (
          <Kommit key="uhrzeit" id={id} type="time" wert={uhr.uhrzeit} onFertig={(w) => onUhr({ uhrzeit: w })} />
        ) : (
          <div class="nebeneinander">
            <label>
              <Kommit id={id} type="number" min="0" max="1440" aria-label="Minuten" wert={String(minuten)} onFertig={(w) => onUhr({ dauer: zahl(w) * 60 + sekunden })} />
              Min.
            </label>
            <label>
              <Kommit type="number" min="0" max="59" wert={String(sekunden)} onFertig={(w) => onUhr({ dauer: minuten * 60 + zahl(w) })} />
              Sek.
            </label>
          </div>
        )}
        <select
          class="uhrart"
          aria-label="Art des Countdowns"
          value={uhr.modus}
          onChange={(e) => onUhr(e.currentTarget.value === 'uhrzeit' ? { uhrzeit: uhr.uhrzeit || uhrzeitIn(10, jetzt) } : { dauer: uhr.dauer || 600 })}
        >
          <option value="uhrzeit">Uhrzeit</option>
          <option value="dauer">Feste Dauer</option>
        </select>
      </div>
      {uhr.modus === 'dauer' && <p class="leise klein">Startet per Knopf im Bereich „Live“.</p>}
    </>
  );
}

function BildFeld({ id, wert, onChange }: { id: string; wert: string; onChange: (w: string) => void }) {
  const { medien, bilderHochladen } = useDienste();
  const datei = useRef<HTMLInputElement>(null);
  const [laedt, setLaedt] = useState(false);
  const hochladen = async (dateien: File[]) => {
    if (!dateien.length) return;
    setLaedt(true);
    const [bild] = await bilderHochladen(dateien.slice(0, 1), 'bilder');
    setLaedt(false);
    if (bild) onChange(bild.pfad);
  };
  return (
    <div class="nebeneinander">
      <select id={id} value={wert} onChange={(e) => onChange(e.currentTarget.value)}>
        <option value="">Kein eigenes Bild</option>
        {wert && !medien.includes(wert) && <option value={wert}>{wert} (Datei fehlt)</option>}
        {medien.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <button type="button" class="knopf" disabled={laedt} onClick={() => datei.current?.click()}>
        {laedt ? 'Lädt …' : 'Hochladen'}
      </button>
      <input
        ref={datei}
        type="file"
        accept={BILD_ARTEN}
        hidden
        onChange={(e) => {
          const liste = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          void hochladen(liste);
        }}
      />
    </div>
  );
}

function Eingabe({ feld, wert, daten, kennung, onChange, onUhr }: { feld: Feld; wert: Feldwert | undefined; daten: Felddaten; kennung: string; onChange: (w: Feldwert) => void; onUhr: (w: UhrEinstellung) => void }) {
  const { produktion } = useDienste();
  const id = `${kennung}-${feld.id}`;
  const text = typeof wert === 'object' || wert === undefined ? '' : String(wert);
  switch (feld.typ) {
    case 'mehrzeilig':
      return <textarea id={id} rows={3} value={text} onInput={(e) => onChange(e.currentTarget.value)} />;
    case 'zahl':
      return <input id={id} type="number" value={text} min={feld.min} max={feld.max} step={feld.schritt ?? 'any'} onInput={(e) => onChange(e.currentTarget.value)} />;
    case 'farbe':
      return <input id={id} type="color" value={text || '#ffffff'} onInput={(e) => onChange(e.currentTarget.value)} />;
    case 'auswahl':
      return (
        <select id={id} value={text} onChange={(e) => onChange(e.currentTarget.value)}>
          {feld.optionen?.map((o) => (
            <option key={o.wert} value={o.wert}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'bild':
      return <BildFeld id={id} wert={text} onChange={onChange} />;
    case 'video':
      return <VideoFeld id={id} wert={text} onChange={onChange} />;
    case 'liste':
      if (feld.videos) return <WerbeFeld id={id} wert={text} sekunden={daten.sekunden} onChange={onChange} />;
      return (
        <select id={id} value={text} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="">Keine</option>
          {text && !produktion.listen.some((l) => l.id === text) && <option value={text}>{text} (noch leer)</option>}
          {produktion.listen.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      );
    case 'uhr':
      return <UhrFeld id={id} uhr={(typeof wert === 'object' ? wert : feld.beispiel) as Uhrwert} onUhr={onUhr} />;
    case 'spieluhr': {
      const w = istSpielwert(wert) ? wert : (feld.beispiel as Spielwert);
      return (
        <div class="nebeneinander">
          <Kommit id={id} type="number" min="0.5" max="240" step="0.5" wert={String(w.dauer / 60)} onFertig={(x) => Number(x) > 0 && onUhr({ dauer: Math.round(Number(x) * 60) })} />
          Min.
        </div>
      );
    }
    // Gezählt wird im Bereich „Live“, dort stehen auch 501 oder 301 und die Legs.
    case 'darts':
      return <p class="leise">501 oder 301, Legs und Punkte stellst du unter „Live“ mit dem Stift ein.</p>;
    default:
      return <input id={id} type="text" value={text} onInput={(e) => onChange(e.currentTarget.value)} />;
  }
}

/** Was in der Beschriftung einer Uhr in Klammern steht. „HH:MM“ braucht das Zeitfeld nicht. */
const uhrHinweis = (f: Feld) => {
  const text = f.typ === 'uhr' ? f.label.slice(kurzesLabel(f.label).length).replace(/^\s*\((?:HH:MM,?\s*)?|\)\s*$/g, '') : '';
  return text && text[0]!.toUpperCase() + text.slice(1);
};

/** Welche Gruppen auf- und zugeklappt wurden. Gilt für alle Grafiken derselben Vorlage, bis das Programm neu lädt. */
const geklappt = new Map<string, boolean>();

/** Alle Felder einer Vorlage, viele davon in Gruppen zum Aufklappen. Was gerade nichts bewirkt, fehlt. */
export function Felder({ vorlage, daten, kennung, onFeld, onUhr }: { vorlage: Vorlage; daten: Felddaten; kennung: string; onFeld: (id: string, w: Feldwert) => void; onUhr: (id: string, w: UhrEinstellung) => void }) {
  const { frei, gruppen } = formular(vorlage, daten);
  const zeile = (f: Feld) => (
    <div class={`feld ${f.typ === 'farbe' ? 'farbe' : ''}`} key={f.id}>
      <label for={`${kennung}-${f.id}`}>{f.typ === 'uhr' ? kurzesLabel(f.label) : f.label}</label>
      <Eingabe feld={f} wert={daten[f.id]} daten={daten} kennung={kennung} onChange={(w) => onFeld(f.id, w)} onUhr={(w) => onUhr(f.id, w)} />
      {uhrHinweis(f) && (daten[f.id] as Uhrwert | undefined)?.modus !== 'dauer' && <p class="leise klein">{uhrHinweis(f)}</p>}
    </div>
  );
  return (
    <>
      {frei.map(zeile)}
      {gruppen.length > 0 && (
        <div class="feldgruppen">
          {gruppen.map((g, i) => {
            const merk = `${vorlage.name}/${g.name}`;
            return (
              <details key={merk} open={geklappt.get(merk) ?? (i === 0 && frei.length === 0)} onToggle={(e) => geklappt.set(merk, e.currentTarget.open)}>
                <summary>
                  <span>
                    <b>{g.name}</b>
                    {g.kurz && <small>{g.kurz}</small>}
                    {!g.kurz && g.farben.length > 0 && (
                      <small class="farbtupfer" aria-hidden="true">
                        {g.farben.map((f, n) => (
                          <i key={n} style={{ background: f }} />
                        ))}
                      </small>
                    )}
                  </span>
                </summary>
                <div class="innen">{g.felder.map(zeile)}</div>
              </details>
            );
          })}
        </div>
      )}
    </>
  );
}
