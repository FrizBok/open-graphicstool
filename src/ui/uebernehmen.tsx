// Vorlagen aus einer anderen Produktion holen, zum Beispiel die Bauchbinde der letzten Veranstaltung.

import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ImportErgebnis } from '../kern/import.ts';
import type { Produktion, ProduktionKurz } from '../kern/typen.ts';
import { Dialog } from './dialoge.tsx';
import { DiensteKontext, useDienste } from './dienste.ts';
import { startwerte } from './helfer.ts';
import { ApiFehler, holen, senden } from './verbindung.ts';
import { Vorschau } from './vorschau.tsx';

export function Uebernehmen({ onZu, onFertig }: { onZu: () => void; onFertig: (ids: string[]) => void }) {
  const dienste = useDienste();
  const { produktion, tu, fragen, melde } = dienste;
  const [andere, setAndere] = useState<ProduktionKurz[] | null>(null);
  const [von, setVon] = useState('');
  const [quelle, setQuelle] = useState<Produktion | null>(null);
  const [wahl, setWahl] = useState<string[]>([]);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    void tu(async () => {
      const liste = (await holen<ProduktionKurz[]>('/api/produktionen')).filter((p) => p.id !== produktion.id && !p.fehlt);
      // Archivierte stehen unten, gerade dort liegen aber oft die Vorlagen vom letzten Mal.
      liste.sort((a, b) => Number(a.archiviert) - Number(b.archiviert));
      setAndere(liste);
      setVon(liste[0]?.id ?? '');
    });
  }, []);
  useEffect(() => {
    let aktuell = true;
    setQuelle(null);
    setWahl([]);
    if (von) void tu(async () => {
      const p = await holen<Produktion>(`/api/produktionen/${encodeURIComponent(von)}`);
      if (aktuell) setQuelle(p);
    });
    return () => {
      aktuell = false;
    };
  }, [von]);

  // Die Vorschaubilder zeigen die Vorlagen der anderen Produktion, mit deren Bildern und Schriften.
  const fremd = useMemo(() => quelle && { ...dienste, produktion: quelle }, [dienste, quelle]);
  const vorlagen = quelle?.vorlagen.filter((v) => v.vorlage) ?? [];

  const uebernimm = async () => {
    setLaeuft(true);
    const sende = (ersetzen: boolean) => senden<ImportErgebnis>('/api/vorlagen/uebernehmen', { von, ids: wahl, ersetzen });
    const ok = await tu(async () => {
      try {
        await sende(false);
      } catch (e) {
        if (!(e instanceof ApiFehler) || e.status !== 409) throw e;
        if (!(await fragen({ titel: 'Vorhandene Vorlagen ersetzen?', text: `${e.message} Deine vorbereiteten Grafiken und ihre Texte bleiben erhalten.`, ja: 'Ersetzen' }))) return setLaeuft(false);
        await sende(true);
      }
      melde(wahl.length === 1 ? 'Vorlage übernommen.' : `${wahl.length} Vorlagen übernommen.`, 'info');
      onFertig(wahl);
    });
    if (!ok) setLaeuft(false);
  };

  return (
    <Dialog titel="Vorlagen aus einer anderen Produktion" zu="Abbrechen" onZu={onZu}>
      {andere?.length === 0 && <p>Es gibt noch keine andere Produktion.</p>}
      {!!andere?.length && (
        <>
          <div class="feld">
            <label for="von">Produktion</label>
            <select id="von" value={von} onChange={(e) => setVon(e.currentTarget.value)}>
              {andere.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.archiviert ? ' (Archiv)' : ''}
                </option>
              ))}
            </select>
          </div>
          {fremd && (
            <DiensteKontext.Provider value={fremd}>
              <div class="kacheln abstand">
                {vorlagen.map((v) => (
                  <button key={v.id} class="kachel waehlbar" aria-pressed={wahl.includes(v.id)} title={v.vorlage!.beschreibung} onClick={() => setWahl((w) => (w.includes(v.id) ? w.filter((x) => x !== v.id) : [...w, v.id]))}>
                    <Vorschau vorlage={v.id} daten={startwerte(v.vorlage!)} />
                    <span class="n">{v.vorlage!.name}</span>
                    {produktion.vorlagen.some((x) => x.id === v.id) && <span class="t">Hier schon vorhanden</span>}
                  </button>
                ))}
              </div>
            </DiensteKontext.Provider>
          )}
          {quelle && !vorlagen.length && <p class="leise">Diese Produktion hat keine Vorlagen.</p>}
          <footer>
            <button class="knopf haupt" disabled={!wahl.length || laeuft} onClick={() => void uebernimm()}>
              {wahl.length === 0 ? 'Vorlagen übernehmen' : wahl.length === 1 ? '1 Vorlage übernehmen' : `${wahl.length} Vorlagen übernehmen`}
            </button>
          </footer>
        </>
      )}
    </Dialog>
  );
}
