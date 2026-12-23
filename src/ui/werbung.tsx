// Werbepause in der Bedienoberfläche: Videos und Bilder in die Grafik laden, in „Live“ bedienen.

import { useEffect, useRef, useState } from 'preact/hooks';
import { spotFehler, spotsAus, spotsVon } from '../kern/spots.ts';
import type { EbeneAusgabe, Feldwert, VideoInfo } from '../kern/typen.ts';
import { useDienste, useJetzt } from './dienste.ts';
import { BILD_ARTEN } from './felder.tsx';
import { dauerText, laengeText, MAZ_ARTEN, vorlageVon } from './helfer.ts';
import { prozent, TonBedienung } from './maz.tsx';
import { senden } from './verbindung.ts';

/** Diese Liste entsteht beim ersten Hochladen, wenn noch keine gewählt ist. */
const STANDARD = 'werbung';

export function WerbeFeld({ id, wert, sekunden, onChange }: { id: string; wert: string; sekunden: Feldwert | undefined; onChange: (w: string) => void }) {
  const { produktion, logosHochladen, zeigeLogos } = useDienste();
  const datei = useRef<HTMLInputElement>(null);
  const [anteil, setAnteil] = useState<number | null>(null);
  const liste = produktion.listen.find((l) => l.id === wert);
  const spots = spotsAus(produktion, liste, sekunden);
  const fehlerhaft = liste?.eintraege.filter((e) => e.aktiv && spotFehler(produktion, e)) ?? [];
  const hochladen = async (dateien: File[]) => {
    if (!dateien.length) return;
    setAnteil(0);
    const ziel = wert || STANDARD;
    if ((await logosHochladen(dateien, ziel, setAnteil)) && !wert) onChange(ziel);
    setAnteil(null);
  };
  return (
    <div class="innen eng">
      <div class="nebeneinander">
        <select id={id} value={wert} disabled={anteil !== null} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="">Keine</option>
          {wert && !liste && <option value={wert}>{wert === STANDARD ? 'Werbung' : wert} (noch leer)</option>}
          {produktion.listen.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <button type="button" class="knopf" disabled={anteil !== null} onClick={() => datei.current?.click()}>
          {anteil === null ? 'Hochladen' : prozent(anteil)}
        </button>
        <input
          ref={datei}
          type="file"
          multiple
          accept={`${MAZ_ARTEN},${BILD_ARTEN}`}
          hidden
          onChange={(e) => {
            const dateien = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            void hochladen(dateien);
          }}
        />
      </div>
      <p class="leise klein">
        {spots.length ? `${spots.length === 1 ? '1 läuft' : `${spots.length} laufen nacheinander`}, ein Durchgang dauert ${laengeText(spots.reduce((s, x) => s + x.dauer, 0))}. ` : 'Lade Videos oder Bilder hoch, sie laufen nacheinander. '}
        {liste && (
          <button type="button" class="textknopf" onClick={() => zeigeLogos(liste.id)}>
            Ansehen und sortieren
          </button>
        )}
      </p>
      {fehlerhaft.map((e) => (
        <p key={e.id} role="alert">
          „{e.name}“ wird übersprungen: {spotFehler(produktion, e)}
        </p>
      ))}
    </div>
  );
}

/** In „Live“: was gerade läuft, wie lange noch und was danach kommt. */
export function WerbeBedienung({ ebene }: { ebene: EbeneAusgabe }) {
  const { produktion, tu, versatz, zeigeLogos } = useDienste();
  const jetzt = useJetzt(versatz);
  const vorlage = vorlageVon(produktion, ebene.vorlage);
  const spots = spotsVon(produktion, vorlage, ebene.daten);
  const liste = vorlage?.felder.filter((f) => f.videos).map((f) => String(ebene.daten[f.id] ?? ''))[0];
  const verwalten = liste && produktion.listen.some((l) => l.id === liste) && (
    <button class="knopf" onClick={() => zeigeLogos(liste)}>
      Werbung verwalten
    </button>
  );
  const nr = spots.findIndex((s) => s.id === ebene.spot?.id);
  const spot = spots[nr];
  if (!ebene.spot || !spot) {
    return (
      <div class="schnell">
        <p class="leise klein">In dieser Grafik läuft noch keine Werbung.</p>
        {verwalten && <div>{verwalten}</div>}
      </div>
    );
  }
  const danach = spots[(nr + 1) % spots.length]!;
  const rest = Math.min(ebene.spot.dauer, ebene.spot.start + ebene.spot.dauer - jetzt);
  return (
    <div class="schnell maz werbung" role="group" aria-label="Werbung">
      <div>
        <span class="stand" aria-label="Restzeit">
          {dauerText(Math.max(0, rest) / 1000)}
        </span>
        <span class="leise">
          <span class="spotname">{spot.name || 'Ohne Namen'}</span>
          {nr + 1} von {spots.length}
          {spots.length > 1 && <span class="spotname">Danach: {danach.name || 'Ohne Namen'}</span>}
        </span>
      </div>
      <div>
        <button class="knopf breit" onClick={() => void tu(() => senden('/api/sendung/weiter', { ebene: ebene.ebene }))}>
          {spots.length > 1 ? 'Nächste Werbung' : 'Von vorn'}
        </button>
        {verwalten}
      </div>
      {spots.some((s) => s.video?.ton) && <TonBedienung ebene={ebene} />}
    </div>
  );
}

/** Standbild eines Videos für die Liste. Danach wird die Datei geschlossen, ein Browser hält nur wenige gleichzeitig offen. */
export function VideoBild({ video }: { video: VideoInfo | undefined }) {
  const { produktion } = useDienste();
  const bild = useRef<HTMLCanvasElement>(null);
  const abspielbar = !!video && !video.fehler;
  useEffect(() => {
    if (!abspielbar) return;
    const film = document.createElement('video');
    film.muted = true;
    film.preload = 'auto';
    const zu = () => {
      film.removeAttribute('src');
      film.load();
    };
    film.onloadedmetadata = () => (film.currentTime = Math.min(2, film.duration * 0.2 || 0));
    film.onseeked = () => {
      const c = bild.current;
      if (c) {
        c.width = Math.min(480, film.videoWidth);
        c.height = Math.round((c.width * film.videoHeight) / film.videoWidth);
        c.getContext('2d')!.drawImage(film, 0, 0, c.width, c.height);
      }
      zu();
    };
    film.src = `/p/${encodeURIComponent(produktion.id)}/medien/${video.pfad.split('/').map(encodeURIComponent).join('/')}`;
    return () => {
      film.onseeked = null;
      zu();
    };
  }, [abspielbar, video?.pfad]);
  if (!abspielbar) return <span>{video ? 'Nicht abspielbar' : 'Datei fehlt'}</span>;
  return (
    <>
      <canvas ref={bild} />
      <span class="dauer">{laengeText(video.dauer)}</span>
    </>
  );
}
