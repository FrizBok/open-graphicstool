// Ausgabe auf Bildschirme am Grafik-PC, über eine SDI-Karte und über NDI, drei Seiten im Dialog "Produktion und Ausgabe".

import { useEffect } from 'preact/hooks';
import { BILD_ARTEN, NDI_RATEN, SDI_ARTEN, SDI_FORMATE, type Aufloesung, type BildArt, type Bildschirm, type NdiStand, type SdiArt, type SdiFormat, type SdiStand, type SdiWunsch } from '../kern/typen.ts';
import type { Frage } from './dienste.ts';
import { aufloesungText } from './helfer.ts';
import { aendern } from './verbindung.ts';

type Tu = (fn: () => Promise<unknown>) => Promise<boolean>;

function hinweis(b: Bildschirm, ziel: Aufloesung): string {
  if (!b.angeschlossen) return 'Nicht angeschlossen. Sobald er wieder da ist, geht die Ausgabe von selbst weiter.';
  const teile = [aufloesungText(b)];
  if (b.hertz) teile.push(`${b.hertz.toLocaleString('de-DE')} Hz`);
  if (b.bedienung) teile.push('hier liegt dieses Programm');
  // Bei krummer Windows-Skalierung ist die gemeldete Größe nicht auf den Pixel genau.
  if (b.art && (Math.abs(b.breite - ziel.breite) > 4 || Math.abs(b.hoehe - ziel.hoehe) > 4)) teile.push(`das Bild mit ${aufloesungText(ziel)} wird eingepasst`);
  return teile.join(', ');
}

export function Bildschirme({ bildschirme, aufloesung, tu, fragen }: { bildschirme: Bildschirm[]; aufloesung: Aufloesung; tu: Tu; fragen: (f: Frage) => Promise<boolean> }) {
  const setze = async (b: Bildschirm, art: BildArt | null, feld: HTMLSelectElement) => {
    if (art && !b.art && b.bedienung && !(await fragen({ titel: 'Diesen Bildschirm verdecken?', text: 'Auf ihm liegt gerade das Grafiktool. Die Ausgabe füllt ihn ganz aus. Mit Strg + Umschalt + F12 (am Mac Cmd + Umschalt + F12) schaltest du sie wieder ab.', ja: 'Ausgabe hier zeigen' }))) {
      feld.value = '';
      return;
    }
    if (!(await tu(() => aendern('/api/ausgaben/bildschirm', { id: b.id, art })))) feld.value = b.art ?? '';
  };
  return (
    <>
      <p class="leise">Wähle, was jeder Bildschirm am Grafik-PC zeigt. Die Ausgabe füllt ihn ganz aus und bleibt stehen, auch wenn du zwischen Programmen wechselst.</p>
      <div>
        {bildschirme.map((b) => (
          <div class="weg" key={b.id}>
            <label for={`bild-${b.id}`}>
              {b.name}
              <span class="leise klein">{hinweis(b, aufloesung)}</span>
            </label>
            <select id={`bild-${b.id}`} value={b.art ?? ''} onChange={(e) => void setze(b, (e.currentTarget.value || null) as BildArt | null, e.currentTarget)}>
              <option value="">Keine Ausgabe</option>
              {(b.angeschlossen ? BILD_ARTEN : BILD_ARTEN.filter((a) => a.art === b.art)).map((a) => (
                <option key={a.art} value={a.art}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {bildschirme.length < 2 && <p class="leise">Für HDMI einen zweiten Bildschirm oder den Bildmischer anschließen und in Windows „Erweitern“ wählen (Windows-Taste + P).</p>}
      {bildschirme.some((b) => b.art === 'maske') && <p class="leise">Am Bildmischer das Bild als Fill und die Maske als Key wählen, bei Blackmagic mit „Pre Multiplied Key“.</p>}
    </>
  );
}

export function Sdi({ sdi, tu }: { sdi: SdiStand; tu: Tu }) {
  const setze = (wunsch: Partial<SdiWunsch>) => void tu(() => aendern('/api/ausgaben/sdi', wunsch));
  const suche = () => tu(() => aendern('/api/ausgaben/sdi', { suchen: true }));
  // Vielleicht wurde die Karte inzwischen anders eingestellt.
  useEffect(() => void suche(), []);
  const geraet = sdi.geraete.find((g) => g.id === sdi.geraet);
  const mitMaske = sdi.art === 'bildmaske';
  const geht = geraet && (mitMaske ? geraet.formateMaske : geraet.formate);
  return (
    <>
      <p class="leise">Gibt das Bild direkt über eine DeckLink-Karte von Blackmagic aus. Windows sieht die Karte nicht als Bildschirm, deshalb kann nichts anderes ins Bild kommen.</p>
      {sdi.installiert === false && !sdi.geraet && (
        <p>
          Dafür braucht der Grafik-PC eine DeckLink-Karte, Windows und den kostenlosen Treiber „Desktop Video“ von{' '}
          <a href="https://www.blackmagicdesign.com/de/support/family/capture-and-playback" target="_blank" rel="noopener">
            blackmagicdesign.com
          </a>
          .
        </p>
      )}
      {sdi.installiert && !sdi.geraete.length && !sdi.geraet && <p>Der Treiber ist installiert, aber er meldet keine Karte mit SDI-Ausgang.</p>}
      {(sdi.geraete.length > 0 || sdi.geraet) && (
        <div>
          <div class="weg">
            <label for="sdi-geraet">Ausgang der Karte</label>
            <select
              id="sdi-geraet"
              value={sdi.geraet ?? ''}
              onChange={(e) => {
                const g = sdi.geraete.find((x) => x.id === e.currentTarget.value);
                setze({ geraet: e.currentTarget.value || null, ...(g && mitMaske && !g.formateMaske.length && { art: 'schwarz' }) });
              }}
            >
              <option value="">Keine Ausgabe</option>
              {sdi.geraete.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              {sdi.geraet && !geraet && <option value={sdi.geraet}>{sdi.name || 'Ausgang'} (nicht gefunden)</option>}
            </select>
          </div>
          <div class="weg">
            <label for="sdi-art">Signal</label>
            <select id="sdi-art" value={sdi.art} onChange={(e) => setze({ art: e.currentTarget.value as SdiArt })}>
              {SDI_ARTEN.map((a) => (
                <option key={a.art} value={a.art} disabled={a.art === 'bildmaske' && !!geraet && !geraet.formateMaske.length}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div class="weg">
            <label for="sdi-format">
              Videoformat
              <span class="leise klein">wie am Bildmischer eingestellt</span>
            </label>
            <select id="sdi-format" value={sdi.format} onChange={(e) => setze({ format: e.currentTarget.value as SdiFormat })}>
              {SDI_FORMATE.filter((f) => !geht || geht.includes(f.format) || f.format === sdi.format).map((f) => (
                <option key={f.format} value={f.format}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      {sdi.geraet && sdi.fehler && <p role="alert">SDI läuft nicht: {sdi.fehler}</p>}
      {sdi.laeuft && <p>Die Karte sendet {mitMaske ? 'Bild und Maske' : 'das Bild'}.</p>}
      {geraet && !geraet.formateMaske.length && (
        <p class="leise">Dieser Ausgang benutzt nur einen Anschluss. Für Bild und Maske im Programm „Blackmagic Desktop Video Setup“ unter „Connector Mapping“ zwei Anschlüsse wählen, zum Beispiel „SDI 1 & SDI 2“, und dieses Fenster neu öffnen.</p>
      )}
      {sdi.geraet && mitMaske && (
        <p class="leise">Bei der DeckLink Duo 2 kommt die Maske aus dem ersten der beiden Anschlüsse und das Bild aus dem zweiten. Am Mischer das Bild als Fill und die Maske als Key wählen, bei Blackmagic mit „Pre Multiplied Key“.</p>
      )}
      <div class="knopfreihe">
        <button class="knopf" onClick={() => void suche()}>
          Neu nach Karten suchen
        </button>
      </div>
    </>
  );
}

export function Ndi({ ndi, tu }: { ndi: NdiStand; tu: Tu }) {
  const setze = (wunsch: { an?: boolean; rate?: number }) => void tu(() => aendern('/api/ausgaben/ndi', wunsch));
  return (
    <>
      <p class="leise">Schickt das Bild mit Transparenz über das Netzwerk an vMix, OBS oder einen NDI-Mischer.</p>
      {!ndi.installiert && (
        <p>
          Dafür fehlt auf dem Grafik-PC die NDI-Runtime. Installiere die kostenlosen NDI Tools von{' '}
          <a href="https://ndi.video/tools/" target="_blank" rel="noopener">
            ndi.video/tools
          </a>{' '}
          und öffne dieses Fenster danach neu.
        </p>
      )}
      <div class="weg">
        <label class="haken">
          <input type="checkbox" checked={ndi.an} disabled={!ndi.installiert && !ndi.an} onChange={(e) => setze({ an: e.currentTarget.checked })} />
          Als NDI-Quelle „{ndi.name}“ senden
        </label>
        <select aria-label="Bilder pro Sekunde" value={String(ndi.rate)} onChange={(e) => setze({ rate: Number(e.currentTarget.value) })}>
          {NDI_RATEN.map((r) => (
            <option key={r} value={String(r)}>
              {r} Bilder pro Sekunde
            </option>
          ))}
        </select>
      </div>
      {ndi.fehler && <p role="alert">NDI läuft nicht: {ndi.fehler}</p>}
      {ndi.installiert && ndi.an && !ndi.fehler && (
        <p>{ndi.empfaenger ? `${ndi.empfaenger === 1 ? 'Ein Gerät nimmt' : `${ndi.empfaenger} Geräte nehmen`} das Bild gerade ab.` : 'Sendet, aber noch hat es niemand ausgewählt.'}</p>
      )}
      <p class="leise klein fuss">
        NDI® is a registered trademark of Vizrt NDI AB,{' '}
        <a href="https://ndi.video/" target="_blank" rel="noopener">
          ndi.video
        </a>
      </p>
    </>
  );
}
