// Dialog für Videos mit Transparenz: welche Datei wann läuft und wo Texte darüber stehen.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Buehne, EBENEN_WAHL } from './buehne.tsx';
import { Dialog } from './dialoge.tsx';
import { useDienste } from './dienste.ts';
import { dateiStamm, vorlageVon } from './helfer.ts';
import { feldKennung } from './seite.ts';
import { aendern, ladeHoch, senden } from './verbindung.ts';

export const istWebm = (d: File) => /\.webm$/i.test(d.name);

type Teil = 'ein' | 'steht' | 'aus';
interface Quelle {
  name: string;
  url: string;
  /** Fehlt, wenn das Video schon in der Vorlage liegt. */
  datei?: File;
}
interface Text {
  /** Leer bei neuen Texten. Vorhandene behalten ihre Kennung, damit ausgefüllte Grafiken weiter passen. */
  feld: string;
  label: string;
  beispiel: string;
  x: number;
  y: number;
  breite: number;
  groesse: number;
  farbe: string;
  ausrichtung: 'links' | 'mitte' | 'rechts';
  fett: boolean;
}
/** Block "einstellungen" in der index.html einer Video-Vorlage. */
interface Plan {
  videos: Partial<Record<Teil, string>>;
  ende: 'stehen' | 'weg' | 'schleife';
  ton: boolean;
  texteAb?: number;
  texte: Omit<Text, 'label' | 'beispiel'>[];
}

const BLOCK = /(<script type="application\/json" id="einstellungen">)([\s\S]*?)(<\/script>)/;
const TEILE: [Teil, string][] = [
  ['ein', 'Beim Einblenden'],
  ['steht', 'Solange die Grafik steht (Schleife)'],
  ['aus', 'Beim Ausblenden'],
];

/** Errät aus dem Dateinamen, wofür ein Video gedacht ist. */
function verteile(dateien: Quelle[]): Partial<Record<Teil, number>> {
  const wahl: Partial<Record<Teil, number>> = {};
  if (dateien.length > 1) {
    dateien.forEach((q, i) => {
      const n = q.name.toLowerCase();
      if (/(^|[^a-z])(aus|out|outro|ende|end)([^a-z]|$)/.test(n)) wahl.aus ??= i;
      else if (/loop|schleife|steh|hold|idle|mitte/.test(n)) wahl.steht ??= i;
      else wahl.ein ??= i;
    });
    wahl.ein ??= dateien.findIndex((_, i) => !Object.values(wahl).includes(i));
  }
  if (wahl.ein === undefined || wahl.ein < 0) wahl.ein = 0;
  return wahl;
}

const dauerVon = (url: string) =>
  new Promise<number>((ok, fehler) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) return ok(v.duration);
      // Manche Programme schreiben keine Länge in die Datei. Beim Sprung ans Ende rechnet der Browser sie aus.
      v.ondurationchange = () => Number.isFinite(v.duration) && ok(v.duration);
      v.currentTime = 1e7;
      setTimeout(() => ok(0), 4000);
    };
    v.onerror = () => fehler(new Error('Dieses Video lässt sich nicht abspielen. Exportiere es bitte als WebM (VP9).'));
    v.src = url;
  });

export function VideoDialog({ dateien, vorlage, onZu, onFertig }: { dateien?: File[]; vorlage?: string; onZu: () => void; onFertig: (id: string) => void }) {
  const { produktion } = useDienste();
  const { breite: B, hoehe: H } = produktion.aufloesung;
  const alt = vorlage ? vorlageVon(produktion, vorlage) : null;
  const basis = vorlage ? `/p/${encodeURIComponent(produktion.id)}/vorlagen/${encodeURIComponent(vorlage)}/` : '';
  const [quellen, setQuellen] = useState<Quelle[]>([]);
  const [wahl, setWahl] = useState<Partial<Record<Teil, number>>>({});
  const [name, setName] = useState(alt?.name ?? dateiStamm(dateien?.[0]?.name ?? 'Video').replace(/[-_]+/g, ' '));
  const [ebene, setEbene] = useState(alt?.ebene ?? 3);
  const [ende, setEnde] = useState<Plan['ende']>('stehen');
  const [ton, setTon] = useState(false);
  const [texteAb, setTexteAb] = useState(0.5);
  const [texte, setTexte] = useState<Text[]>([]);
  const [auswahl, setAuswahl] = useState(0);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const weitere = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (dateien) {
      const q = dateien.map((d) => ({ name: d.name, url: URL.createObjectURL(d), datei: d }));
      setQuellen(q);
      setWahl(verteile(q));
      // Ein einzelnes kurzes Video ist meist ein Intro oder Stinger und geht am Ende von selbst weg.
      if (q.length === 1) setEnde('weg');
      return () => q.forEach((x) => URL.revokeObjectURL(x.url));
    }
    fetch(`${basis}index.html`)
      .then((r) => r.text())
      .then((html) => {
        const plan = JSON.parse(BLOCK.exec(html)![2]!) as Plan;
        const da = TEILE.filter(([t]) => plan.videos[t]);
        setQuellen(da.map(([t]) => ({ name: plan.videos[t]!, url: basis + plan.videos[t] })));
        setWahl(Object.fromEntries(da.map(([t], i) => [t, i])));
        setEnde(plan.ende);
        setTon(plan.ton);
        setTexteAb(plan.texteAb ?? 0);
        setTexte(
          plan.texte.map((t) => {
            const f = alt?.felder.find((x) => x.id === t.feld);
            return { ...t, label: f?.label ?? t.feld, beispiel: String(f?.beispiel ?? '') };
          }),
        );
      })
      .catch(() => setFehler('Die Einstellungen dieser Vorlage lassen sich nicht lesen.'));
  }, []);

  const zeigen = quellen[wahl.steht ?? wahl.ein ?? 0];
  const t = texte[auswahl];
  const aendereText = (neu: Partial<Text>) => setTexte((l) => l.map((x, i) => (i === auswahl ? { ...x, ...neu } : x)));
  const neuerText = () => {
    setTexte([...texte, { feld: '', label: texte.length ? `Text ${texte.length + 1}` : 'Name', beispiel: texte.length ? 'Text' : 'Dr. Anna Beispiel', x: 10, y: texte.length ? Math.min(90, texte.at(-1)!.y + 8) : 70, breite: 50, groesse: Math.round(H / 18), farbe: '#ffffff', ausrichtung: 'links', fett: !texte.length }]);
    setAuswahl(texte.length);
  };

  const ziehe = (ev: PointerEvent, nr: number) => {
    ev.preventDefault();
    setAuswahl(nr);
    const el = ev.currentTarget as HTMLElement;
    const flaeche = el.closest('.buehne')!.getBoundingClientRect();
    const start = texte[nr]!;
    const [sx, sy] = [ev.clientX, ev.clientY];
    el.setPointerCapture(ev.pointerId);
    const runde = (n: number) => Math.round(Math.min(98, Math.max(0, n)) * 10) / 10;
    el.onpointermove = (e) => {
      const [x, y] = [runde(start.x + ((e.clientX - sx) / flaeche.width) * 100), runde(start.y + ((e.clientY - sy) / flaeche.height) * 100)];
      setTexte((l) => l.map((v, i) => (i === nr ? { ...v, x, y } : v)));
    };
    el.onpointerup = el.onpointercancel = () => (el.onpointermove = null);
  };

  const speichere = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return setFehler('Bitte einen Namen eingeben.');
    setFehler('');
    try {
      setLaeuft('Videos werden geprüft …');
      const dauer: Partial<Record<Teil, number>> = {};
      for (const [teil] of TEILE) if (wahl[teil] !== undefined) dauer[teil] = await dauerVon(quellen[wahl[teil]!]!.url);
      const id = vorlage ?? (await senden<{ id: string }>('/api/vorlagen/video', { name: name.trim() })).id;
      const videos: Plan['videos'] = {};
      const pfad = `/api/vorlagen/${encodeURIComponent(id)}`;
      for (const [teil, text] of TEILE) {
        const q = wahl[teil] === undefined ? undefined : quellen[wahl[teil]!];
        if (!q) continue;
        if (!q.datei) videos[teil] = q.name;
        else {
          setLaeuft(`${text}: „${q.name}“ wird übertragen …`);
          // Eigener Name je Fassung: Die Grafik kann gerade laufen, und Browser behalten Videos im Speicher.
          videos[teil] = `${teil}-${Date.now().toString(36)}.webm`;
          await ladeHoch(`${pfad}/video?name=${videos[teil]}`, q.datei);
        }
      }
      const vergeben = new Set(texte.map((x) => x.feld).filter(Boolean));
      const mitFeld = texte.map((x) => ({ ...x, feld: x.feld || feldKennung(x.label || 'Text', vergeben) }));
      const geht = !videos.steht && ende === 'weg';
      const plan: Plan = { videos, ende, ton, texteAb, texte: mitFeld.map(({ label: _l, beispiel: _b, ...x }) => x) };
      const html = await (await fetch(`/p/${encodeURIComponent(produktion.id)}/vorlagen/${encodeURIComponent(id)}/index.html`)).text();
      await aendern(pfad, {
        beschreibung: {
          format: 1,
          name: name.trim(),
          ebene,
          aufloesung: { breite: B, hoehe: H },
          ausblendDauer: Math.min(10000, videos.aus ? Math.round((dauer.aus ?? 0) * 1000) + 200 : 450),
          ...(geht && dauer.ein ? { standzeit: Math.ceil(dauer.ein * 10) / 10 } : {}),
          felder: mitFeld.map((x) => ({ id: x.feld, typ: 'mehrzeilig', label: x.label.trim() || x.feld, beispiel: x.beispiel })),
        },
        html: html.replace(BLOCK, (_, a: string, _b, c: string) => `${a}\n${JSON.stringify(plan, null, 2).replaceAll('</', '<\\/')}\n${c}`),
      });
      onFertig(id);
    } catch (err) {
      setFehler((err as Error).message);
      setLaeuft('');
    }
  };

  const zahl = (id: string, text: string, wert: number, setze: (n: number) => void, min: number, max: number, schritt = 1) => (
    <div class="feld">
      <label for={id}>{text}</label>
      <input id={id} type="number" min={min} max={max} step={schritt} value={wert} onInput={(e) => e.currentTarget.value !== '' && setze(Math.min(max, Math.max(min, Number(e.currentTarget.value))))} />
    </div>
  );
  const dateiWahl = useMemo(
    () =>
      quellen.map((q, i) => (
        <option key={i} value={String(i)}>
          {q.name}
        </option>
      )),
    [quellen],
  );

  return (
    <Dialog titel={vorlage ? 'Video und Texte einrichten' : 'Neue Vorlage aus Video'} zu="Abbrechen" breit onZu={onZu}>
      <form class="tabelle" onSubmit={(e) => void speichere(e)}>
        <div class="innen">
          <div class="feld">
            <label for="v-name">Name der Vorlage</label>
            <input id="v-name" type="text" maxLength={100} value={name} onInput={(e) => setName(e.currentTarget.value)} />
          </div>
          <div class="feld">
            <label for="v-ebene">Was ist es?</label>
            <select id="v-ebene" value={String(ebene)} onChange={(e) => setEbene(Number(e.currentTarget.value))}>
              {EBENEN_WAHL.map(([n, text]) => (
                <option key={n} value={String(n)}>
                  {text}
                </option>
              ))}
            </select>
          </div>
          {TEILE.map(([teil, text]) => (
            <div class="feld" key={teil}>
              <label for={`v-${teil}`}>{text}</label>
              <select id={`v-${teil}`} value={String(wahl[teil] ?? '')} onChange={(e) => setWahl({ ...wahl, [teil]: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })}>
                {teil !== 'ein' && <option value="">Kein eigenes Video</option>}
                {dateiWahl}
              </select>
            </div>
          ))}
          <div>
            <button type="button" class="knopf" onClick={() => weitere.current?.click()}>
              Weiteres Video wählen
            </button>
            <input
              ref={weitere}
              type="file"
              accept=".webm"
              multiple
              hidden
              onChange={(e) => {
                const neu = [...(e.currentTarget.files ?? [])].filter(istWebm);
                e.currentTarget.value = '';
                setQuellen([...quellen, ...neu.map((d) => ({ name: d.name, url: URL.createObjectURL(d), datei: d }))]);
              }}
            />
          </div>
          {wahl.steht === undefined && (
            <div class="feld">
              <label for="v-ende">Wenn das Video zu Ende ist</label>
              <select id="v-ende" value={ende} onChange={(e) => setEnde(e.currentTarget.value as Plan['ende'])}>
                <option value="weg">Grafik ausblenden, zum Beispiel Intro oder Stinger</option>
                <option value="stehen">Letztes Bild stehen lassen</option>
                <option value="schleife">Von vorn beginnen</option>
              </select>
            </div>
          )}
          <label class="haken">
            <input type="checkbox" checked={ton} onChange={(e) => setTon(e.currentTarget.checked)} />
            Ton des Videos in der Ausgabe abspielen
          </label>
        </div>
        <div class="innen">
          <Buehne breite={B} hoehe={H}>
            {zeigen && <video ref={video} key={zeigen.url} src={zeigen.url} muted autoplay loop playsInline style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
            {texte.map((x, i) => (
              <div
                key={i}
                class={`videotext ${i === auswahl ? 'gewaehlt' : ''}`}
                onPointerDown={(ev) => ziehe(ev, i)}
                style={{ left: `${x.x}%`, top: `${x.y}%`, width: `${x.breite}%`, fontSize: `${x.groesse}px`, color: x.farbe, fontWeight: x.fett ? 700 : 400, textAlign: x.ausrichtung === 'mitte' ? 'center' : x.ausrichtung === 'rechts' ? 'right' : 'left', outlineWidth: `${B / 480}px` }}
              >
                {x.beispiel || x.label}
              </div>
            ))}
          </Buehne>
          <div class="nebeneinander knoepfe umbruch">
            {texte.map((x, i) => (
              <button type="button" key={i} class="knopf" aria-pressed={i === auswahl} onClick={() => setAuswahl(i)}>
                {x.label || `Text ${i + 1}`}
              </button>
            ))}
            <button type="button" class="knopf still" onClick={neuerText}>
              Text hinzufügen
            </button>
          </div>
          {t && (
            <div class="innen" key={auswahl}>
              <p class="leise klein">Text im Bild an die richtige Stelle ziehen.</p>
              <div class="nebeneinander">
                <div class="feld">
                  <label for="t-label">Beschriftung im Formular</label>
                  <input id="t-label" type="text" maxLength={60} value={t.label} onInput={(e) => aendereText({ label: e.currentTarget.value })} />
                </div>
                <div class="feld">
                  <label for="t-beispiel">Beispieltext</label>
                  <input id="t-beispiel" type="text" maxLength={200} value={t.beispiel} onInput={(e) => aendereText({ beispiel: e.currentTarget.value })} />
                </div>
              </div>
              <div class="nebeneinander">
                {zahl('t-groesse', 'Größe', t.groesse, (groesse) => aendereText({ groesse }), 8, 1000)}
                {zahl('t-breite', 'Breite in %', t.breite, (breite) => aendereText({ breite }), 2, 100)}
                {zahl('t-ab', 'Alle Texte ab Sekunde', texteAb, setTexteAb, 0, 60, 0.1)}
              </div>
              <div class="nebeneinander">
                <div class="feld">
                  <label for="t-ausrichtung">Ausrichtung</label>
                  <select id="t-ausrichtung" value={t.ausrichtung} onChange={(e) => aendereText({ ausrichtung: e.currentTarget.value as Text['ausrichtung'] })}>
                    <option value="links">Links</option>
                    <option value="mitte">Mitte</option>
                    <option value="rechts">Rechts</option>
                  </select>
                </div>
                <div class="feld">
                  <label for="t-farbe">Farbe</label>
                  <input id="t-farbe" type="color" value={t.farbe} onInput={(e) => aendereText({ farbe: e.currentTarget.value })} />
                </div>
                <label class="haken">
                  <input type="checkbox" checked={t.fett} onChange={(e) => aendereText({ fett: e.currentTarget.checked })} />
                  Fett
                </label>
                <button
                  type="button"
                  class="knopf still"
                  onClick={() => {
                    setTexte(texte.filter((_, i) => i !== auswahl));
                    setAuswahl(0);
                  }}
                >
                  Text entfernen
                </button>
              </div>
            </div>
          )}
          {fehler && <p role="alert">{fehler}</p>}
          <div class="nebeneinander knoepfe">
            <button class="knopf haupt" disabled={!!laeuft || !zeigen}>
              {vorlage ? 'Speichern' : 'Vorlage anlegen'}
            </button>
            {laeuft && <span role="status">{laeuft}</span>}
          </div>
        </div>
      </form>
    </Dialog>
  );
}
