// Notfall-PC: die Seite im Dialog "Produktion und Ausgabe", die Ansicht am mitlaufenden PC und die Warnung, wenn beide senden.

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { STANDARD_AUFLOESUNG, type Info, type KopieStand, type Menge, type NotfallStand, type ZustandNachricht } from '../kern/typen.ts';
import { useJetzt, type Frage } from './dienste.ts';
import { titelAusDaten, titelVon, vorlageVon } from './helfer.ts';
import { aendern, loeschen, senden } from './verbindung.ts';

type Tu = (fn: () => Promise<unknown>) => Promise<boolean>;
type Fragen = (f: Frage) => Promise<boolean>;

/** Größere Abweichungen sieht man, wenn eine Grafik die Uhrzeit zeigt. */
const UHR_GRENZE = 2000;

const groesse = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const menge = (m: Menge) => `${m.dateien === 1 ? 'eine Datei' : `${m.dateien} Dateien`} (${groesse(m.bytes)})`;
export const istKomplett = (k: KopieStand | null) => !!k?.geprueft && !k.fehler && !k.aktiv.dateien && !k.andere.dateien;

/** Kurzer Stand für die Navigation. */
export function notfallStand(n: NotfallStand): { text: string; an?: boolean } {
  if (!n.partner) return { text: 'Nicht eingerichtet' };
  if (n.konflikt) return { text: 'Beide PCs senden', an: true };
  if (!n.verbunden) return { text: 'Nicht verbunden', an: true };
  return { text: istKomplett(n.kopie) ? (n.rolle === 'haupt' ? `„${n.partner.name}“ ist bereit` : 'Bereit') : 'Kopiert noch', an: true };
}

/** Wie weit der Notfall-PC mit dem Kopieren ist. */
function Kopie({ kopie }: { kopie: KopieStand | null }) {
  if (!kopie?.geprueft) return <p>Die Dateien der beiden PCs werden verglichen.</p>;
  const { aktiv, andere, fehler } = kopie;
  return (
    <>
      {aktiv.dateien > 0 ? (
        <p>
          Von der geöffneten Produktion {aktiv.dateien === 1 ? 'fehlt' : 'fehlen'} noch {menge(aktiv)}.
        </p>
      ) : (
        <p>Die geöffnete Produktion ist vollständig kopiert, mit allen Bildern und Videos.</p>
      )}
      {andere.dateien > 0 && <p class="leise">Aus anderen Produktionen {andere.dateien === 1 ? 'fehlt' : 'fehlen'} noch {menge(andere)}.</p>}
      {fehler && <p role="alert">{fehler}</p>}
    </>
  );
}

/** Wann der andere PC zuletzt zu hören war. Die Zeit kommt vom Grafiktool, `versatz` gleicht die Uhr dieses Geräts an. */
function Zuletzt({ kontakt, versatz }: { kontakt: number | null; versatz: number }) {
  const jetzt = useJetzt(versatz);
  if (kontakt === null) return null;
  const s = Math.max(0, Math.round((jetzt - kontakt) / 1000));
  return <>Zuletzt gehört {s < 90 ? `vor ${s === 1 ? 'einer Sekunde' : `${s} Sekunden`}` : `um ${new Date(kontakt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`}.</>;
}

function Unterschiede({ n, version }: { n: NotfallStand; version: string | undefined }) {
  return (
    <>
      {n.andereVersion && (
        <p role="alert">
          Auf „{n.partner!.name}“ läuft Version {n.andereVersion}, hier {version}. Installiere auf beiden PCs dieselbe.
        </p>
      )}
      {Math.abs(n.versatz) > UHR_GRENZE && <p class="leise">Die Uhren der beiden PCs gehen {Math.round(Math.abs(n.versatz) / 1000)} Sekunden auseinander. Countdowns und MAZen laufen trotzdem richtig weiter, nur eine eingeblendete Uhrzeit wäre falsch.</p>}
    </>
  );
}

const trennen = async (n: NotfallStand, tu: Tu, fragen: Fragen) => {
  const text =
    n.rolle === 'reserve'
      ? `Dieser PC folgt „${n.partner!.name}“ dann nicht mehr und kann ihn nicht mehr ersetzen. Was schon kopiert ist, bleibt hier.`
      : `„${n.partner!.name}“ läuft dann nicht mehr mit und kann nicht übernehmen, wenn dieser PC ausfällt. Die Sendung läuft weiter.`;
  if (await fragen({ titel: 'Notfall-PC trennen?', text, ja: 'Trennen' })) await tu(() => loeschen('/api/notfall'));
};

/** Seite "Notfall-PC" im Dialog. */
export function NotfallSeite({ notfall: n, info, versatz, tu, fragen, adresse }: { notfall: NotfallStand; info: Info | null; versatz: number; tu: Tu; fragen: Fragen; adresse: (name: string, text: string) => ComponentChildren }) {
  const [ziel, setZiel] = useState('');
  const [pin, setPin] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const amGrafikPc = !!info?.amGrafikPc;

  if (!n.partner) {
    const einrichten = async (e: Event) => {
      e.preventDefault();
      setLaeuft(true);
      await tu(() => aendern('/api/notfall', { adresse: ziel, pin }));
      setLaeuft(false);
    };
    const netz = info?.bedienung.slice(1) ?? [];
    return (
      <>
        <p>Ein zweiter PC läuft mit demselben Stand mit: alle Produktionen mit ihren Bildern und Videos und alles, was gerade auf Sendung ist. Fällt der Haupt-PC aus, übernimmt der zweite auf Knopfdruck.</p>
        {amGrafikPc ? (
          <>
            <section>
              <header>
                <h3>Dieser PC macht die Sendung</h3>
              </header>
              {netz.length ? (
                <>
                  <p class="leise">Starte das Grafiktool auf dem zweiten PC und trage dort auf dieser Seite die Adresse ein. Verlangt dieser PC eine PIN, trage sie dort mit ein.</p>
                  {netz.map((a) => adresse(a.name, new URL(a.url).host))}
                </>
              ) : (
                <p class="leise">Dieser PC ist mit keinem Netzwerk verbunden. Verbinde beide PCs mit demselben Netzwerk, am besten per Kabel.</p>
              )}
            </section>
            <section>
              <header>
                <h3>Dieser PC soll der Notfall-PC sein</h3>
              </header>
              <form class="innen" onSubmit={(e) => void einrichten(e)}>
                <div class="nebeneinander oben">
                  <div class="feld">
                    <label for="nf-adresse">Adresse des Haupt-PCs</label>
                    <input id="nf-adresse" type="text" autoComplete="off" spellcheck={false} placeholder="192.168.0.10" value={ziel} onInput={(e) => setZiel(e.currentTarget.value)} />
                  </div>
                  <div class="feld kurz">
                    <label for="nf-pin">PIN, falls nötig</label>
                    <input id="nf-pin" type="text" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onInput={(e) => setPin(e.currentTarget.value)} />
                  </div>
                </div>
                <p class="leise klein">Eigene Produktionen dieses PCs bleiben erhalten. Er zeigt auf seinen Ausgaben nichts, solange er nur mitläuft.</p>
                <div class="knopfreihe">
                  <button class="knopf haupt" disabled={laeuft || !ziel.trim()}>
                    {laeuft ? 'Verbindet …' : 'Als Notfall-PC mitlaufen'}
                  </button>
                </div>
              </form>
            </section>
          </>
        ) : (
          <p class="leise">Einrichten lässt er sich nur an den beiden PCs selbst.</p>
        )}
      </>
    );
  }

  const name = `„${n.partner.name}“`;
  return (
    <>
      {n.rolle === 'reserve' ? (
        <p>Dieser PC läuft als Notfall-PC von {name} mit und sendet nicht.</p>
      ) : n.verbunden ? (
        <>
          <p>{name} läuft als Notfall-PC mit.</p>
          <Kopie kopie={n.kopie} />
        </>
      ) : (
        <p>
          {name} läuft gerade nicht mit. <Zuletzt kontakt={n.kontakt} versatz={versatz} /> Sobald er wieder im Netzwerk ist, verbindet er sich von selbst.
        </p>
      )}
      <Unterschiede n={n} version={info?.version} />
      <section>
        <header>
          <h3>So kommt der Wechsel ins Bild</h3>
        </header>
        <ul class="wege">
          <li>
            <b>OBS und vMix mit Browser-Quelle</b> wechseln von selbst zu dem PC, der sendet. Eine Quelle reicht.
          </li>
          <li>
            <b>Mischer über HDMI oder SDI:</b> Schließe beide PCs an, jeden an einen eigenen Eingang. Der Notfall-PC zeigt dort nichts, bis er übernimmt. Danach schaltest du am Mischer auf seinen Eingang um.
          </li>
          <li>
            <b>NDI:</b> Jeder PC ist eine eigene Quelle. Lege beide an, und schalte nach der Übernahme um.
          </li>
          <li>
            <b>Stream Deck:</b> Companion wechselt von selbst, wenn es auf einem PC läuft, der noch an ist.
          </li>
        </ul>
        <p class="leise klein">Bildschirme, SDI, NDI und Tongerät stellst du an jedem der beiden PCs selbst ein.</p>
      </section>
      <div class="knopfreihe">
        {n.rolle === 'haupt' && (
          <a class="knopf" href={`http://${n.partner.adressen[0]}/`} target="_blank" rel="noopener">
            Notfall-PC im Browser öffnen
          </a>
        )}
        {amGrafikPc && (
          <button class="knopf" onClick={() => void trennen(n, tu, fragen)}>
            Trennen
          </button>
        )}
      </div>
    </>
  );
}

/** Was der Notfall-PC statt "Vorbereiten" und "Live" zeigt. */
export function Mitlaufen({ notfall: n, zustand, versatz, info, tu, fragen }: { notfall: NotfallStand; zustand: ZustandNachricht; versatz: number; info: Info | null; tu: Tu; fragen: Fragen }) {
  const [laeuft, setLaeuft] = useState(false);
  const { produktion, ebenen } = zustand;
  const { breite, hoehe } = produktion?.aufloesung ?? STANDARD_AUFLOESUNG;
  const name = `„${n.partner!.name}“`;
  const fehlt = !n.kopie?.geprueft || n.kopie.aktiv.dateien > 0;
  const adresse = n.partner!.adressen[0];
  // Auf dem Handy wäre „dieser PC“ das falsche Gerät.
  const hier = info?.amGrafikPc ? 'Dieser PC' : `„${n.name}“`;

  const uebernehmen = async () => {
    // Ohne Verbindung zählt jede Sekunde. Solange der Haupt-PC läuft, wäre ein Versehen aber auf Sendung zu sehen.
    if (n.verbunden) {
      const text = `${name} sendet gerade und antwortet. Übernimmst du, hört er sofort auf und läuft danach selbst mit.${fehlt ? ' Hier sind noch nicht alle Dateien da, einzelne Grafiken oder Videos können fehlen.' : ''}`;
      if (!(await fragen({ titel: 'Jetzt übernehmen?', text, ja: 'Übernehmen' }))) return;
    }
    setLaeuft(true);
    await tu(() => senden('/api/notfall/uebernehmen'));
    setLaeuft(false);
  };

  return (
    <main id="mitlaufen">
      <section class="innen">
        <h1>{n.verbunden ? `${hier} läuft als Notfall-PC mit` : `${name} antwortet nicht`}</h1>
        {n.verbunden ? (
          <>
            <p>Er ist mit {name} verbunden und zeigt auf seinen Ausgaben nichts.</p>
            <Kopie kopie={n.kopie} />
          </>
        ) : (
          <>
            <p>
              {n.fehler || 'Der PC ist ausgefallen, oder das Netzwerk ist unterbrochen.'} <Zuletzt kontakt={n.kontakt} versatz={versatz} />
            </p>
            {fehlt && <p role="alert">{n.kopie?.geprueft ? `Von der Produktion ${n.kopie.aktiv.dateien === 1 ? 'fehlt' : 'fehlen'} hier ${menge(n.kopie.aktiv)}.` : 'Ob hier alle Dateien da sind, ließ sich noch nicht prüfen.'}</p>}
          </>
        )}
        <Unterschiede n={n} version={info?.version} />
        <button class={n.verbunden ? 'uebernehmen' : 'uebernehmen bereit'} disabled={laeuft} onClick={() => void uebernehmen()}>
          <b>{laeuft ? 'Übernimmt …' : 'Übernehmen'}</b>
          <small>{n.verbunden ? 'Nur nötig, wenn der Haupt-PC Probleme macht' : `${hier} sendet sofort, an derselben Stelle`}</small>
        </button>
        {!n.verbunden && <p class="leise">Ist {name} noch auf Sendung und nur das Netzwerk weg, senden danach beide. Das meldet das Grafiktool, sobald sie sich wieder sehen.</p>}
        {n.kopie?.gesichert && (
          <p class="leise klein">
            Eigene Dateien, die der Abgleich ersetzt hat, liegen in <span class="pfad">{n.kopie.gesichert}</span>.
          </p>
        )}
        <div class="knopfreihe">
          {n.verbunden && (
            <a class="knopf" href={`http://${adresse}/`} target="_blank" rel="noopener">
              Bedienung von {name} öffnen
            </a>
          )}
          {info?.amGrafikPc && (
            <button class="knopf still" onClick={() => void trennen(n, tu, fragen)}>
              Nicht mehr mitlaufen
            </button>
          )}
        </div>
      </section>
      <section class="innen">
        <h2>{n.verbunden ? 'Das wäre bei einer Übernahme zu sehen' : 'Das ist zu sehen, sobald du übernimmst'}</h2>
        <div class="bild sendebild" style={{ aspectRatio: `${breite} / ${hoehe}`, '--verhaeltnis': String(breite / hoehe) }}>
          <iframe src="/ausgabe?vorschau" title="Vorschau der Übernahme" tabIndex={-1} />
        </div>
        {produktion && (
          <p class="leise">
            {produktion.name}
            {ebenen.length
              ? `: ${ebenen
                  .map((e) => {
                    const x = produktion.eintraege.find((y) => y.id === e.eintrag);
                    const v = vorlageVon(produktion, e.vorlage);
                    return x ? titelVon(x, v) : titelAusDaten(v, e.daten) || v?.name || e.vorlage;
                  })
                  .join(', ')}`
              : ', nichts eingeblendet'}
          </p>
        )}
      </section>
    </main>
  );
}

/** Nach einer Unterbrechung im Netzwerk können beide PCs senden. Keiner hört von selbst auf, das entscheidet ein Mensch. */
export function BeideSenden({ notfall: n, tu }: { notfall: NotfallStand; tu: Tu }) {
  const name = `„${n.partner?.name ?? ''}“`;
  const hier = `„${n.name}“`;
  return (
    <div class="getrennt" role="alert">
      <p>
        Beide PCs senden gerade, {hier} und {name}. Welcher soll weitermachen? Der andere hört sofort auf und läuft mit.
      </p>
      <div class="knopfreihe">
        <button class="knopf" onClick={() => void tu(() => senden('/api/notfall/uebernehmen'))}>
          {hier}
        </button>
        <button class="knopf" onClick={() => void tu(() => senden('/api/notfall/zuruecktreten'))}>
          {name}
        </button>
      </div>
    </div>
  );
}
