// Wo Produktionen liegen: der Standardordner in den Einstellungen und ein eigener Ort je Produktion.

import type { ProduktionKurz, SpeicherortStand } from '../kern/typen.ts';
import { aendern, senden } from './verbindung.ts';

/** Fragt am Grafik-PC nach einem Ordner, null = abgebrochen. */
export const waehleOrdner = async (): Promise<string | null> => (await senden<{ ordner: string | null }>('/api/speicherort/waehlen')).ordner;

export function OrtZeile({ ordner, fehlt }: { ordner: string; fehlt?: boolean }) {
  return (
    <p class="ort">
      <span title={ordner}>{ordner}</span>
      {fehlt && <b role="alert">Gerade nicht erreichbar</b>}
    </p>
  );
}

/** Speicherort einer neuen Produktion. `ordner` null = Standardordner. */
export function OrtWahl({ standard, ordner, onOrdner, tu }: { standard: SpeicherortStand; ordner: string | null; onOrdner: (o: string | null) => void; tu: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  return (
    <div class="feld" role="group" aria-label="Speicherort">
      <label>Speicherort{ordner === null && ' (Standardordner)'}</label>
      <OrtZeile ordner={ordner ?? standard.standard} fehlt={ordner === null && !standard.erreichbar} />
      <div class="knopfreihe">
        <button type="button" class="knopf" onClick={() => void tu(async () => onOrdner((await waehleOrdner()) ?? ordner))}>
          Anderen Ordner wählen
        </button>
        {ordner !== null && (
          <button type="button" class="knopf still" onClick={() => onOrdner(null)}>
            Standardordner nehmen
          </button>
        )}
      </div>
    </div>
  );
}

export function SpeicherortSeite({ stand, produktionen, onStand, onVerschieben, tu }: { stand: SpeicherortStand; produktionen: ProduktionKurz[]; onStand: (s: SpeicherortStand) => void; onVerschieben: (p: ProduktionKurz, ordner: string | null) => void; tu: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const setze = (ordner: string | null) => tu(async () => onStand(await aendern<SpeicherortStand>('/api/speicherort', { ordner })));
  const woanders = produktionen.filter((p) => p.ordner);
  return (
    <>
      <p class="leise">Im Standardordner entstehen neue Produktionen. Für eine einzelne kannst du beim Anlegen oder später einen anderen Ort wählen.</p>
      <OrtZeile ordner={stand.standard} fehlt={!stand.erreichbar} />
      {!stand.erreichbar && <p class="leise">Schließe das Laufwerk an. Die Produktionen darin erscheinen dann wieder in der Liste.</p>}
      <div class="knopfreihe">
        <button
          class="knopf"
          onClick={() =>
            void tu(async () => {
              const o = await waehleOrdner();
              if (o) await setze(o);
            })
          }
        >
          Anderen Ordner wählen
        </button>
        {!stand.urspruenglich && (
          <button class="knopf still" onClick={() => void setze(null)}>
            Ursprünglichen Ordner nehmen
          </button>
        )}
      </div>
      {woanders.length > 0 && (
        <section>
          <header>
            <h3 class="gruppe">An anderen Orten</h3>
          </header>
          <ul class="prodliste orte">
            {woanders.map((p) => (
              <li key={p.id}>
                <div class="n">
                  {p.name}
                  <OrtZeile ordner={p.ordner!} fehlt={p.fehlt} />
                </div>
                {!p.fehlt && stand.erreichbar && (
                  <button class="knopf" aria-label={`${p.name} in den Standardordner verschieben`} onClick={() => onVerschieben(p, null)}>
                    Hierher verschieben
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
