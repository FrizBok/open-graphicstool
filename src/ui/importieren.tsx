// Dialog "Importieren": eine Ablage für Grafikpakete (ZIP), einzelne Vorlagen (HTML), Videos, Bilder und Tabellen.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { TabellenErgebnis } from '../kern/ablauf.ts';
import type { ImportErgebnis } from '../kern/import.ts';
import type { Blatt } from '../kern/tabelle.ts';
import type { Feld, Felddaten } from '../kern/typen.ts';
import { Dialog } from './dialoge.tsx';
import { useDienste } from './dienste.ts';
import { dateiStamm, istUhrfeld, startetImAblauf, startwerte, vorlageVon } from './helfer.ts';
import { ApiFehler, ladeHoch, senden } from './verbindung.ts';
import { MAZ_ARTEN } from './maz.tsx';
import { istWebm } from './video.tsx';
import { schickeText } from './vorlagen.tsx';
import { Vorschau } from './vorschau.tsx';

const istBild = (d: File) => /\.(png|jpe?g|svg|webp|gif|avif)$/i.test(d.name);
const istZip = (d: File) => /\.zip$/i.test(d.name);
const istSeite = (d: File) => /\.html?$/i.test(d.name);
const istVideo = (d: File) => MAZ_ARTEN.split(',').some((a) => d.name.toLowerCase().endsWith(a));
const istAnderesVideo = (d: File) => /\.(mkv|avi|mxf|mpe?g|m2ts|mts|wmv|flv)$/i.test(d.name);
const istTabelle = (d: File) => /\.(xlsx|xlsm|xls|csv|tsv|txt)$/i.test(d.name);

type Auftrag = { art: 'zip' | 'seite' | 'maz'; datei: File } | { art: 'webm'; dateien: File[] } | { art: 'bilder'; dateien: File[] } | { art: 'tabelle'; datei: File };
interface Ergebnis {
  text: string;
  knopf?: string;
  tu?: () => unknown;
  /** Importierte Vorlagen, damit Hinweise dazu erscheinen. */
  vorlagen?: string[];
}

export function Importieren({ start, onZu, onVorbereiten }: { start: File[]; onZu: () => void; onVorbereiten: () => void }) {
  const dienste = useDienste();
  const { produktion, fragen, waehleProduktion, legeAusVorlagen, zeigeLogos, zeigeVorlage, richteEin, neuesVideo, videoHochladen, legeMaz } = dienste;
  const [auftraege, setAuftraege] = useState<Auftrag[]>([]);
  const [ergebnisse, setErgebnisse] = useState<Ergebnis[]>([]);
  const datei = useRef<HTMLInputElement>(null);

  const annehmen = (alle: File[]) => {
    const webm = alle.filter(istWebm);
    const dateien = alle.filter((d) => !istVideo(d));
    const bilder = dateien.filter(istBild);
    const fremd = dateien.filter((d) => !istBild(d) && !istZip(d) && !istSeite(d) && !istTabelle(d));
    setErgebnisse([
      ...fremd.map((d) => ({
        text: istAnderesVideo(d)
          ? `„${d.name}“ kann das Grafiktool nicht abspielen. Speichere das Video bitte als MP4 (H.264 mit AAC-Ton).`
          : `„${d.name}“ lässt sich nicht importieren. Möglich sind ZIP, HTML, MP4, MOV, WebM, PNG, JPG, SVG, Excel (.xlsx) und CSV.`,
      })),
    ]);
    setAuftraege((a) => [
      ...a,
      ...dateien.filter(istZip).map((datei): Auftrag => ({ art: 'zip', datei })),
      ...dateien.filter(istSeite).map((datei): Auftrag => ({ art: 'seite', datei })),
      ...(bilder.length ? [{ art: 'bilder', dateien: bilder } as Auftrag] : []),
      ...dateien.filter(istTabelle).map((datei): Auftrag => ({ art: 'tabelle', datei })),
      ...alle.filter((d) => istVideo(d) && !istWebm(d)).map((datei): Auftrag => ({ art: 'maz', datei })),
      ...(webm.length ? [{ art: 'webm', dateien: webm } as Auftrag] : []),
    ]);
  };
  useEffect(() => {
    if (start.length) annehmen(start);
  }, [start]);

  const fertig = (e: Ergebnis | null) => {
    if (e) setErgebnisse((l) => [...l, e]);
    setAuftraege((a) => a.slice(1));
  };
  const zuUndDann = (fn: () => unknown) => async () => {
    await fn();
    onZu();
  };

  const auftrag = auftraege[0];
  /** Erste importierte Vorlage, zu der es Hinweise oder Fehler gibt. */
  const hinweise = (e: Ergebnis) => produktion.vorlagen.find((v) => e.vorlagen?.includes(v.id) && (v.fehler.length || v.warnungen.length))?.id;
  useEffect(() => {
    if (auftrag?.art !== 'zip' && auftrag?.art !== 'seite') return;
    void (async () => {
      const pfad = `/api/import?name=${encodeURIComponent(auftrag.datei.name)}`;
      try {
        let e: ImportErgebnis;
        const nicht = () => fertig({ text: `„${auftrag.datei.name}“ wurde nicht importiert.` });
        const ersetzen = (meldung: string) => fragen({ titel: 'Vorhandene Vorlagen ersetzen?', text: `${meldung} Deine vorbereiteten Grafiken und ihre Texte bleiben erhalten.`, ja: 'Ersetzen' });
        if (auftrag.art === 'seite') {
          const r = await schickeText(await auftrag.datei.text(), dateiStamm(auftrag.datei.name), ersetzen);
          if (!r) return nicht();
          e = r;
        } else try {
          e = await ladeHoch<ImportErgebnis>(pfad, auftrag.datei);
        } catch (err) {
          if (!(err instanceof ApiFehler) || err.status !== 409) throw err;
          if (!(await ersetzen(err.message))) return nicht();
          e = await ladeHoch<ImportErgebnis>(`${pfad}&ersetzen=1`, auftrag.datei);
        }
        if (e.art === 'produktionen') {
          const p = e.produktionen[0]!;
          fertig({
            text: e.produktionen.length === 1 ? `Die Produktion „${p.name}“ ist importiert.` : `${e.produktionen.length} Produktionen sind importiert: ${e.produktionen.map((x) => x.name).join(', ')}.`,
            knopf: `„${p.name}“ öffnen`,
            tu: zuUndDann(() => waehleProduktion(p.id)),
          });
        } else if (e.art === 'einrichten') {
          const id = e.vorlage;
          fertig({ text: `„${auftrag.datei.name}“ ist eine eigene HTML-Seite. Lege noch fest, was sich daran ändern lässt.`, knopf: 'Einrichten', tu: zuUndDann(() => richteEin(id)) });
        } else {
          const ids = e.vorlagen;
          fertig({
            vorlagen: ids,
            text: ids.length === 1 ? `Die Vorlage „${ids[0]}“ ist importiert.` : `${ids.length} Vorlagen sind importiert.`,
            knopf: ids.length === 1 ? 'Grafik daraus anlegen' : 'Aus jeder eine Grafik anlegen',
            tu: zuUndDann(async () => {
              await legeAusVorlagen(ids);
              onVorbereiten();
            }),
          });
        }
      } catch (err) {
        fertig({ text: `„${auftrag.datei.name}“: ${err instanceof Error ? err.message : String(err)}` });
      }
    })();
  }, [auftrag]);

  // Videos kopieren. Wer den Dialog schließt, bricht das Kopieren ab.
  const [anteil, setAnteil] = useState(0);
  useEffect(() => {
    if (auftrag?.art !== 'maz') return;
    const abbruch = new AbortController();
    void (async () => {
      setAnteil(0);
      const { name } = auftrag.datei;
      try {
        await legeMaz(await videoHochladen(auftrag.datei, setAnteil, abbruch.signal));
        fertig({ text: `„${name}“ ist als MAZ im Ablauf.`, knopf: 'Ansehen', tu: zuUndDann(onVorbereiten) });
      } catch (err) {
        if (!abbruch.signal.aborted) fertig({ text: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => abbruch.abort();
  }, [auftrag]);

  return (
    <Dialog titel="Importieren" onZu={onZu}>
      {ergebnisse.map((e, i) => (
        <div class="ergebnis" role="status" key={i}>
          <p>
            {e.text}
            {hinweise(e) && (
              <>
                {' '}
                <button class="textknopf" onClick={() => void zuUndDann(() => zeigeVorlage(hinweise(e)!))()}>
                  Dazu gibt es Hinweise.
                </button>
              </>
            )}
          </p>
          {e.knopf && (
            <button class="knopf haupt" onClick={() => void e.tu?.()}>
              {e.knopf}
            </button>
          )}
        </div>
      ))}
      {(auftrag?.art === 'zip' || auftrag?.art === 'seite') && <p role="status">„{auftrag.datei.name}“ wird geprüft und eingelesen …</p>}
      {auftrag?.art === 'maz' && (
        <div class="innen eng" role="status">
          <p>
            „{auftrag.datei.name}“ wird {anteil < 1 ? `kopiert, ${Math.floor(anteil * 100)} %` : 'geprüft'} …
          </p>
          <progress value={anteil} />
        </div>
      )}
      {auftrag?.art === 'webm' && (
        <WebmZiel
          dateien={auftrag.dateien}
          onMaz={() => setAuftraege((a) => [...auftrag.dateien.map((datei): Auftrag => ({ art: 'maz', datei })), ...a.slice(1)])}
          onGrafik={() => {
            onZu();
            neuesVideo(auftrag.dateien);
          }}
        />
      )}
      {auftrag?.art === 'bilder' && <BilderZiel key={auftraege.length} dateien={auftrag.dateien} onFertig={fertig} onListe={(id) => zuUndDann(() => zeigeLogos(id))} />}
      {auftrag?.art === 'tabelle' && (
        <TabellenZiel
          key={auftrag.datei.name + auftraege.length}
          datei={auftrag.datei}
          onFertig={(e) => fertig(e && { ...e, knopf: 'Grafiken ansehen', tu: zuUndDann(onVorbereiten) })}
          onFehler={(text) => fertig({ text })}
        />
      )}
      {!auftrag && (
        <>
          <button class="ablage" onClick={() => datei.current?.click()}>
            <span>
              <b>Dateien hierher ziehen</b>
              oder klicken und auswählen
            </span>
          </button>
          <input
            ref={datei}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const l = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = '';
              if (l.length) annehmen(l);
            }}
          />
          <ul class="arten">
            <li>
              Grafikpaket als ZIP
              <span>Zum Beispiel ein Paket von Claude oder eine gesicherte Produktion. Vorhandenes wird nur nach einer Rückfrage ersetzt.</span>
            </li>
            <li>
              Eigene HTML-Seite
              <span>Du wählst danach, welche Texte und Bilder sich ändern lassen. Gehören weitere Dateien dazu, pack alles zusammen als ZIP.</span>
            </li>
            <li>
              Video
              <span>MP4, MOV oder WebM als MAZ mit Ton, auch sehr große Dateien. Aus WebM mit Transparenz wird auf Wunsch eine Grafik mit Texten.</span>
            </li>
            <li>
              Logos und Bilder
              <span>PNG, JPG oder SVG. Du wählst, in welche Liste sie kommen.</span>
            </li>
            <li>
              Liste aus Excel oder CSV
              <span>Jede Zeile wird eine fertige Grafik, zum Beispiel eine Bauchbinde pro Referent.</span>
            </li>
          </ul>
          {produktion.vorlagen.length === 0 && <p class="leise">In dieser Produktion sind noch keine Vorlagen.</p>}
        </>
      )}
    </Dialog>
  );
}

// ----- Videos -----

function WebmZiel({ dateien, onMaz, onGrafik }: { dateien: File[]; onMaz: () => void; onGrafik: () => void }) {
  return (
    <div class="innen">
      <p>{dateien.length === 1 ? `Was soll aus „${dateien[0]!.name}“ werden?` : `Was soll aus den ${dateien.length} WebM-Videos werden?`}</p>
      <div class="entweder">
        <button onClick={onMaz}>
          <b>MAZ</b>
          <span>Läuft einmal durch, mit Ton und Restzeit.</span>
        </button>
        <button onClick={onGrafik}>
          <b>Grafik</b>
          <span>Mit Transparenz und eigenen Texten darüber, zum Beispiel eine animierte Bauchbinde.</span>
        </button>
      </div>
    </div>
  );
}

// ----- Bilder -----

function BilderZiel({ dateien, onFertig, onListe }: { dateien: File[]; onFertig: (e: Ergebnis | null) => void; onListe: (id: string) => () => unknown }) {
  const { produktion, logosHochladen, bilderHochladen } = useDienste();
  const listen = produktion.listen.filter((l) => !l.fehler.length);
  const [ziel, setZiel] = useState(listen.find((l) => l.id === 'sponsoren')?.id ?? listen[0]?.id ?? 'sponsoren');
  const [laedt, setLaedt] = useState(false);
  const los = async (e: Event) => {
    e.preventDefault();
    setLaedt(true);
    const menge = (n: number) => (n === 1 ? '1 Bild ist' : `${n} Bilder sind`);
    if (ziel) {
      const n = await logosHochladen(dateien, ziel);
      onFertig(n ? { text: `${menge(n)} hochgeladen.`, knopf: 'Logos ansehen', tu: onListe(ziel) } : null);
    } else {
      const n = (await bilderHochladen(dateien, 'bilder')).length;
      onFertig(n ? { text: `${menge(n)} hochgeladen und bei jedem Bildfeld auswählbar.` } : null);
    }
  };
  return (
    <form class="innen" onSubmit={(e) => void los(e)}>
      <p>{dateien.length === 1 ? `„${dateien[0]!.name}“` : `${dateien.length} Bilder`}</p>
      <div class="feld">
        <label for="bild-ziel">Wohin?</label>
        <select id="bild-ziel" value={ziel} onChange={(e) => setZiel(e.currentTarget.value)}>
          {listen.map((l) => (
            <option key={l.id} value={l.id}>
              In die Liste „{l.name}“
            </option>
          ))}
          {!produktion.listen.some((l) => l.id === 'sponsoren') && <option value="sponsoren">In eine neue Liste „Sponsoren“</option>}
          <option value="">Nur als Bild für Bildfelder</option>
        </select>
      </div>
      <div class="nebeneinander knoepfe">
        <button class="knopf haupt" disabled={laedt}>
          {laedt ? 'Wird hochgeladen …' : 'Hochladen'}
        </button>
        <button type="button" class="knopf still" disabled={laedt} onClick={() => onFertig(null)}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

// ----- Tabellen -----

const schlicht = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]/g, '');

/** Sucht zu einem Feld die Spalte mit dem passendsten Namen. -1 = keine. */
export function passendeSpalte(feld: Pick<Feld, 'id' | 'label'>, kopf: string[]): number {
  const namen = [schlicht(feld.label.replace(/\(.*\)/, '')), schlicht(feld.id)].filter(Boolean);
  const spalten = kopf.map(schlicht);
  const gleich = spalten.findIndex((s) => namen.includes(s));
  if (gleich >= 0) return gleich;
  return spalten.findIndex((s) => s.length >= 3 && namen.some((n) => n.length >= 3 && (s.startsWith(n) || n.startsWith(s))));
}

/** Zellentext → Feldwert. Bei einer Auswahl zählt auch die Beschriftung. */
function zellenwert(feld: Feld, text: string): string {
  if (feld.typ !== 'auswahl') return text;
  return feld.optionen?.find((o) => schlicht(o.label) === schlicht(text) || o.wert === text)?.wert ?? text;
}

function TabellenZiel({ datei, onFertig, onFehler }: { datei: File; onFertig: (e: Ergebnis | null) => void; onFehler: (text: string) => void }) {
  const { produktion, tu } = useDienste();
  const vorlagen = produktion.vorlagen.filter((v) => v.vorlage?.felder.some((f) => f.typ === 'text' || f.typ === 'mehrzeilig'));
  const [blaetter, setBlaetter] = useState<Blatt[] | null>(null);
  const [blattNr, setBlattNr] = useState(0);
  const [vorlageId, setVorlageId] = useState(() => (vorlagen.find((v) => /bauchbinde/i.test(v.vorlage!.name)) ?? vorlagen[0])?.id ?? '');
  const [mitKopf, setMitKopf] = useState(true);
  const [spalten, setSpalten] = useState<Record<string, number>>({});
  const [schluessel, setSchluessel] = useState(0);
  const [imAblauf, setImAblauf] = useState(true);
  const [zaehlung, setZaehlung] = useState<TabellenErgebnis | null>(null);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    ladeHoch<{ blaetter: Blatt[] }>(`/api/tabelle?name=${encodeURIComponent(datei.name)}`, datei).then(
      (r) => {
        const voll = r.blaetter.filter((b) => b.zeilen.length);
        if (voll.length) setBlaetter(voll);
        else onFehler(`„${datei.name}“ ist leer.`);
      },
      (e: Error) => onFehler(`„${datei.name}“: ${e.message}`),
    );
  }, []);

  const vorlage = vorlageVon(produktion, vorlageId);
  const blatt = blaetter?.[blattNr];
  const kopf = blatt?.zeilen[0] ?? [];
  const felder = vorlage?.felder.filter((f) => !istUhrfeld(f) && f.typ !== 'liste' && !f.gruppe) ?? [];

  // Spalten vorschlagen, sobald Blatt oder Vorlage feststehen.
  useEffect(() => {
    if (!vorlage || !blatt) return;
    const neu: Record<string, number> = {};
    for (const f of felder) {
      const nr = passendeSpalte(f, mitKopf ? kopf : []);
      if (nr >= 0 && !Object.values(neu).includes(nr)) neu[f.id] = nr;
    }
    // Ohne erkennbare Namen: Textfelder der Reihe nach.
    if (!Object.keys(neu).length) felder.filter((f) => f.typ === 'text' || f.typ === 'mehrzeilig').slice(0, kopf.length).forEach((f, i) => (neu[f.id] = i));
    setSpalten(neu);
    setSchluessel(neu.name ?? neu.titel ?? Object.values(neu)[0] ?? 0);
    setImAblauf(startetImAblauf(vorlage));
  }, [blatt, vorlageId, mitKopf]);

  const anfrage = useMemo(() => {
    if (!vorlage || !blatt) return null;
    const zugeordnet = felder.filter((f) => (spalten[f.id] ?? -1) >= 0);
    const zeilen: { schluessel: string; daten: Felddaten }[] = [];
    blatt.zeilen.slice(mitKopf ? 1 : 0).forEach((z, i) => {
      const daten = Object.fromEntries(zugeordnet.map((f) => [f.id, zellenwert(f, z[spalten[f.id]!] ?? '')]));
      if (Object.values(daten).some((w) => w.trim())) zeilen.push({ schluessel: (z[schluessel] ?? '').trim().slice(0, 200) || `Zeile ${i + 1}`, daten });
    });
    const quelle = (blaetter && blaetter.length > 1 ? `${datei.name}, ${blatt.name}` : datei.name).slice(0, 200);
    return zeilen.length ? { vorlage: vorlageId, quelle, imAblauf, zeilen } : null;
  }, [vorlage, blatt, spalten, schluessel, mitKopf, imAblauf]);

  useEffect(() => {
    setZaehlung(null);
    setFehler('');
    if (!anfrage) return;
    let aktuell = true;
    const t = setTimeout(() => {
      senden<TabellenErgebnis>('/api/eintraege/tabelle', { ...anfrage, probe: true }).then(
        (r) => aktuell && setZaehlung(r),
        (e: Error) => aktuell && setFehler(e.message),
      );
    }, 150);
    return () => {
      aktuell = false;
      clearTimeout(t);
    };
  }, [JSON.stringify(anfrage)]);

  if (!vorlagen.length) {
    return (
      <div class="ergebnis">
        <p>Für eine Liste braucht die Produktion eine Vorlage mit Textfeldern. Importiere zuerst ein Grafikpaket.</p>
        <button class="knopf" onClick={() => onFertig(null)}>
          Zurück
        </button>
      </div>
    );
  }
  if (!blaetter || !blatt) return <p role="status">„{datei.name}“ wird gelesen …</p>;

  const n = (zaehlung?.neu ?? 0) + (zaehlung?.geaendert ?? 0);
  const los = async (e: Event) => {
    e.preventDefault();
    if (!anfrage) return;
    setLaeuft(true);
    let r: TabellenErgebnis | null = null;
    await tu(async () => (r = await senden<TabellenErgebnis>('/api/eintraege/tabelle', anfrage)));
    setLaeuft(false);
    if (r) onFertig({ text: `Aus „${datei.name}“: ${zaehltext(r)}.` });
  };
  const spaltenName = (i: number) => (mitKopf && kopf[i]?.trim()) || `Spalte ${i + 1}`;
  const breite = Math.max(...blatt.zeilen.map((z) => z.length));
  const spaltenOptionen = Array.from({ length: breite }, (_, i) => (
    <option key={i} value={String(i)}>
      {spaltenName(i)}
    </option>
  ));
  return (
    <form class="tabelle" onSubmit={(e) => void los(e)}>
      <div class="innen">
        <p>„{datei.name}“</p>
        {blaetter.length > 1 && (
          <div class="feld">
            <label for="tab-blatt">Blatt</label>
            <select id="tab-blatt" value={String(blattNr)} onChange={(e) => setBlattNr(Number(e.currentTarget.value))}>
              {blaetter.map((b, i) => (
                <option key={i} value={String(i)}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div class="feld">
          <label for="tab-vorlage">Jede Zeile wird eine Grafik mit der Vorlage</label>
          <select id="tab-vorlage" value={vorlageId} onChange={(e) => setVorlageId(e.currentTarget.value)}>
            {vorlagen.map((v) => (
              <option key={v.id} value={v.id}>
                {v.vorlage!.name}
              </option>
            ))}
          </select>
        </div>
        <h3>Welche Spalte gehört in welches Feld?</h3>
        {felder.map((f) => (
          <div class="feld zuordnung" key={f.id}>
            <label for={`tab-${f.id}`}>{f.label}</label>
            <select id={`tab-${f.id}`} value={String(spalten[f.id] ?? -1)} onChange={(e) => setSpalten((s) => ({ ...s, [f.id]: Number(e.currentTarget.value) }))}>
              <option value="-1">Leer lassen</option>
              {spaltenOptionen}
            </select>
          </div>
        ))}
        <details>
          <summary>Weitere Einstellungen</summary>
          <div class="innen">
            <label class="haken">
              <input type="checkbox" checked={mitKopf} onChange={(e) => setMitKopf(e.currentTarget.checked)} />
              Die erste Zeile enthält Überschriften
            </label>
            <label class="haken">
              <input type="checkbox" checked={imAblauf} onChange={(e) => setImAblauf(e.currentTarget.checked)} />
              Neue Grafiken in den Ablauf aufnehmen
            </label>
            <div class="feld">
              <label for="tab-schluessel">Beim nächsten Einlesen wiedererkennen an</label>
              <select id="tab-schluessel" value={String(schluessel)} onChange={(e) => setSchluessel(Number(e.currentTarget.value))}>
                {spaltenOptionen}
              </select>
            </div>
          </div>
        </details>
      </div>
      <div class="innen">
        {vorlage && anfrage && <Vorschau vorlage={vorlageId} daten={{ ...startwerte(vorlage), ...Object.fromEntries(vorlage.felder.filter((f) => f.typ === 'text' || f.typ === 'mehrzeilig').map((f) => [f.id, ''])), ...anfrage.zeilen[0]!.daten }} />}
        <p class="leise">{anfrage ? 'So sieht die erste Zeile aus.' : 'Ordne mindestens einem Feld eine Spalte mit Inhalt zu.'}</p>
        {zaehlung && <p>{zaehltext(zaehlung)}.</p>}
        {zaehlung && zaehlung.fehlend.length > 0 && (
          <p class="leise">
            Nicht mehr in der Tabelle, bleibt aber erhalten: {zaehlung.fehlend.slice(0, 5).join(', ')}
            {zaehlung.fehlend.length > 5 && ` und ${zaehlung.fehlend.length - 5} weitere`}
          </p>
        )}
        {fehler && <p role="alert">{fehler}</p>}
        <div class="nebeneinander knoepfe">
          <button class="knopf haupt" disabled={!zaehlung || n === 0 || laeuft}>
            {n === 0 ? 'Übernehmen' : n === 1 ? '1 Grafik übernehmen' : `${n} Grafiken übernehmen`}
          </button>
          <button type="button" class="knopf still" onClick={() => onFertig(null)}>
            Abbrechen
          </button>
        </div>
      </div>
    </form>
  );
}

function zaehltext(r: TabellenErgebnis): string {
  const teile = [r.neu && `${r.neu} neu`, r.geaendert && `${r.geaendert} geändert`, r.gleich && `${r.gleich} unverändert`].filter(Boolean);
  return teile.length ? teile.join(', ') : 'nichts zu tun';
}
