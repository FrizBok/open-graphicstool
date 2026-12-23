// Bereich "Logos": Listen wie Sponsoren und Veranstalter, die mehrere Grafiken gemeinsam zeigen.

import { useRef, useState } from 'preact/hooks';
import type { Liste, ListenEintrag } from '../kern/typen.ts';
import { useDienste } from './dienste.ts';
import { MAZ_ARTEN, spieltVideos } from './helfer.ts';
import { prozent } from './maz.tsx';
import { VideoBild } from './werbung.tsx';
import { BILD_ARTEN, Kommit } from './felder.tsx';
import { loeschen } from './verbindung.ts';

/** Kennung für eine neue Liste, zum Beispiel "Partner & Förderer" → "partner-foerderer". Bei Bedarf mit Nummer. */
export function listenKennung(name: string, vorhanden: string[]): string {
  const umlaute: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
  const basis =
    name
      .toLowerCase()
      .replace(/[äöüß]/g, (z) => umlaute[z]!)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'liste';
  let id = basis;
  for (let i = 2; vorhanden.includes(id); i++) id = `${basis}-${i}`;
  return id;
}

export function ListenAuswahl({ wahl, onWahl }: { wahl: string | null; onWahl: (id: string) => void }) {
  const { produktion, aendereListe } = useDienste();
  const [neu, setNeu] = useState<string | null>(null);
  const anlegen = async (e: Event) => {
    e.preventDefault();
    const name = neu?.trim();
    if (!name) return setNeu(null);
    const id = listenKennung(name, produktion.listen.map((l) => l.id));
    if (await aendereListe(id, (l) => ({ ...l, name }))) {
      setNeu(null);
      onWahl(id);
    }
  };
  return (
    <div class="rolle listenwahl">
      {produktion.listen.map((l) => (
        <button key={l.id} class="zeile" aria-current={l.id === wahl ? 'true' : undefined} onClick={() => onWahl(l.id)}>
          <span class="n">{l.name}</span>
          <span class="nr">{l.eintraege.length}</span>
        </button>
      ))}
      {neu === null ? (
        <button class="knopf still" onClick={() => setNeu(produktion.listen.length ? '' : 'Sponsoren')}>
          Neue Liste
        </button>
      ) : (
        <form class="neue-liste" onSubmit={(e) => void anlegen(e)}>
          <input class="suche" aria-label="Name der neuen Liste" placeholder="Name, zum Beispiel Sponsoren" maxLength={100} value={neu} autoFocus onInput={(e) => setNeu(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Escape' && setNeu(null)} />
          <button class="knopf haupt">Anlegen</button>
        </form>
      )}
    </div>
  );
}

const medienUrl = (produktion: string, bild: string) => `/p/${encodeURIComponent(produktion)}/medien/${bild.split('/').map(encodeURIComponent).join('/')}`;

export function LogoListe({ liste, onWeg }: { liste: Liste; onWeg: () => void }) {
  const { produktion, aendereListe, logosHochladen, fragen, tu } = useDienste();
  const [zug, setZug] = useState<string | null>(null);
  const [ziel, setZiel] = useState<{ id: string; danach: boolean } | null>(null);
  const [laedt, setLaedt] = useState<number | null>(null);
  const werbung = spieltVideos(produktion, liste.id);
  const datei = useRef<HTMLInputElement>(null);

  const aendere = (fn: (e: ListenEintrag[]) => ListenEintrag[]) => void aendereListe(liste.id, (l) => ({ ...l, eintraege: fn(l.eintraege) }));
  const aendereEines = (id: string, neu: Partial<ListenEintrag>) => aendere((l) => l.map((x) => (x.id === id ? { ...x, ...neu } : x)));
  const verschiebe = (id: string, nach: { id: string; danach: boolean }) =>
    id !== nach.id &&
    aendere((l) => {
      const e = l.find((x) => x.id === id);
      if (!e) return l;
      const ohne = l.filter((x) => x !== e);
      ohne.splice(ohne.findIndex((x) => x.id === nach.id) + (nach.danach ? 1 : 0), 0, e);
      return ohne;
    });
  const hochladen = async (dateien: File[]) => {
    if (!dateien.length) return;
    setLaedt(0);
    await logosHochladen(dateien, liste.id, setLaedt);
    setLaedt(null);
  };
  const loesche = async () => {
    const nutzer = produktion.eintraege.filter((e) => Object.values(e.daten).includes(liste.id)).length;
    const text = nutzer ? `${nutzer === 1 ? 'Eine Grafik zeigt' : `${nutzer} Grafiken zeigen`} diese Liste und ${nutzer === 1 ? 'hat' : 'haben'} danach keine ${werbung ? 'Werbung' : 'Logos'} mehr.` : 'Keine Grafik zeigt diese Liste.';
    if (await fragen({ titel: `Liste „${liste.name}“ löschen?`, text: `${text} Die Dateien bleiben erhalten.`, ja: 'Löschen' })) {
      if (await tu(() => loeschen(`/api/listen/${encodeURIComponent(liste.id)}`))) onWeg();
    }
  };

  if (liste.fehler.length) {
    return (
      <section class="logos">
        <h1>{liste.name}</h1>
        <p>Diese Liste ist beschädigt und lässt sich hier nicht ändern. {liste.fehler.join(' ')}</p>
      </section>
    );
  }
  return (
    <section class="logos" aria-label={liste.name}>
      <header>
        <div>
          <Kommit class="listenname" aria-label="Name der Liste" maxLength={100} wert={liste.name} onFertig={(name) => name.trim() && void aendereListe(liste.id, (l) => ({ ...l, name }))} />
          <p class="leise">{werbung ? 'Videos und Bilder laufen in dieser Reihenfolge nacheinander und dann wieder von vorn.' : 'Die Grafiken zeigen diese Logos in dieser Reihenfolge.'} Änderungen gelten sofort, auch auf Sendung.</p>
        </div>
        <button class="knopf still" onClick={() => void loesche()}>
          Liste löschen
        </button>
      </header>
      <div class="lgitter">
        {liste.eintraege.map((e, i) => (
          <div
            key={e.id}
            class={`lkarte ${e.aktiv ? '' : 'aus'} ${ziel?.id === e.id && zug !== e.id ? (ziel.danach ? 'ziel-danach' : 'ziel') : ''}`}
            onDragOver={(ev) => {
              if (!zug) return;
              ev.preventDefault();
              const r = ev.currentTarget.getBoundingClientRect();
              const danach = ev.clientX > r.left + r.width / 2;
              if (ziel?.id !== e.id || ziel.danach !== danach) setZiel({ id: e.id, danach });
            }}
            onDrop={(ev) => {
              if (!zug || !ziel) return;
              ev.preventDefault();
              verschiebe(zug, ziel);
            }}
          >
            <div
              class="lbild"
              draggable
              tabIndex={0}
              role="group"
              aria-label={`${e.name || (werbung ? 'Eintrag' : 'Logo')}, Platz ${i + 1}. Alt und Pfeiltaste ändert die Reihenfolge`}
              onKeyDown={(ev) => {
                const nachbar = ev.altKey && (ev.key === 'ArrowLeft' ? liste.eintraege[i - 1] : ev.key === 'ArrowRight' ? liste.eintraege[i + 1] : undefined);
                if (!nachbar) return;
                ev.preventDefault();
                verschiebe(e.id, { id: nachbar.id, danach: ev.key === 'ArrowRight' });
              }}
              onDragStart={(ev) => {
                setZug(e.id);
                ev.dataTransfer?.setData('text/plain', e.name);
              }}
              onDragEnd={() => {
                setZug(null);
                setZiel(null);
              }}
            >
              {e.video ? <VideoBild key={e.video} video={produktion.videos.find((v) => v.pfad === e.video)} /> : e.bild ? <img src={medienUrl(produktion.id, e.bild)} alt="" draggable={false} /> : <span>Ohne Bild</span>}
            </div>
            <Kommit aria-label={werbung ? 'Name des Eintrags' : 'Name des Logos'} wert={e.name} maxLength={200} onFertig={(name) => aendereEines(e.id, { name })} />
            <div class="lfuss">
              <label class="haken">
                <input type="checkbox" checked={e.aktiv} onChange={(ev) => aendereEines(e.id, { aktiv: ev.currentTarget.checked })} />
                Anzeigen
              </label>
              <button class="knopf still" onClick={() => aendere((l) => l.filter((x) => x.id !== e.id))}>
                Entfernen
              </button>
            </div>
          </div>
        ))}
        <button class="ablage" disabled={laedt !== null} onClick={() => datei.current?.click()}>
          <span>
            <b>{laedt !== null ? `Wird hochgeladen, ${prozent(laedt)}` : werbung ? 'Videos und Bilder hochladen' : 'Logos hochladen'}</b>
            {werbung ? 'MP4, MOV, WebM, PNG oder JPG' : 'PNG, JPG oder SVG'}
          </span>
        </button>
        <input
          ref={datei}
          type="file"
          multiple
          accept={werbung ? `${MAZ_ARTEN},${BILD_ARTEN}` : BILD_ARTEN}
          hidden
          onChange={(e) => {
            const dateien = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            void hochladen(dateien);
          }}
        />
      </div>
    </section>
  );
}
