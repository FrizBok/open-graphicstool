// Bedienoberfläche: hält die Verbindung zum Kern und wechselt zwischen "Vorbereiten" und "Live".

import { render } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AusgabenStand, Eintrag, Info, Liste, ListenEintrag, NotfallStand, ProduktionKurz, ServerNachricht, UpdateStand, ZustandNachricht } from '../kern/typen.ts';
import { NeueGrafik, Rueckfrage } from './dialoge.tsx';
import { DiensteKontext, useJetzt, type Dienste, type Frage } from './dienste.ts';
import { MAZ_ID, MAZ_VORLAGE } from '../kern/maz.ts';
import { dateiStamm, istVideo, spieltVideos, startetImAblauf, startwerte, vorlageVon } from './helfer.ts';
import { meldePegel } from './maz.tsx';
import { Importieren } from './importieren.tsx';
import { Live, type Sicht } from './live.tsx';
import { ListenAuswahl, LogoListe } from './logos.tsx';
import { BeideSenden, Mitlaufen } from './notfall.tsx';
import { ProduktionDialog, type Seite } from './produktion.tsx';
import { aendern, allesAngekommen, holen, kopieren, ladeHoch, ladeHochMitStand, liveVerbindung, loeschen, senden } from './verbindung.ts';
import { Sperre } from './zugang.tsx';
import { Bearbeiten, GrafikListe } from './vorbereiten.tsx';
import { Einrichten } from './einrichten.tsx';
import { sichereAlle, vergissAlle } from './entwurf.ts';
import { Uebernehmen } from './uebernehmen.tsx';
import { useVerlaufTasten, VerlaufKnoepfe, type Richtung, type VerlaufStand } from './verlauf.tsx';
import { VideoDialog } from './video.tsx';
import { MitClaude, VorlagenAnsicht, VorlagenListe } from './vorlagen.tsx';

interface Meldung {
  id: number;
  art: 'fehler' | 'info';
  text: string;
}

type Ort = { bereich: 'vorbereiten'; teil: 'grafiken' | 'logos' | 'vorlagen' } | { bereich: 'live'; sicht: Sicht };
const ORTE: Record<string, Ort> = {
  '#vorbereiten': { bereich: 'vorbereiten', teil: 'grafiken' },
  '#logos': { bereich: 'vorbereiten', teil: 'logos' },
  '#vorlagen': { bereich: 'vorbereiten', teil: 'vorlagen' },
  '#live': { bereich: 'live', sicht: 'uebersicht' },
  '#ablauf': { bereich: 'live', sicht: 'ablauf' },
};
const VORBEREITEN = ORTE['#vorbereiten']!;

type VorlagenDialog = { art: 'claude'; vorlage?: string } | { art: 'uebernehmen' } | { art: 'einrichten'; vorlage: string } | { art: 'video'; vorlage?: string; dateien?: File[] };

/** Uhrzeit des Grafik-PCs, damit alle Bedienplätze dieselbe Zeit sehen. */
function Uhr({ versatz }: { versatz: number }) {
  const jetzt = useJetzt(versatz);
  return <time title="Uhrzeit des Grafik-PCs">{new Date(jetzt).toLocaleTimeString('de-DE')}</time>;
}

function App({ pruefeZugang }: { pruefeZugang: () => Promise<void> }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [ausgaben, setAusgaben] = useState<AusgabenStand | null>(null);
  const [updates, setUpdates] = useState<UpdateStand | null>(null);
  const [notfall, setNotfall] = useState<NotfallStand | null>(null);
  const [zustand, setZustand] = useState<ZustandNachricht | null>(null);
  const [verbunden, setVerbunden] = useState(false);
  const [produktionen, setProduktionen] = useState<ProduktionKurz[]>([]);
  const [umzug, setUmzug] = useState<string | null>(null);
  const [medien, setMedien] = useState<string[]>([]);
  const [medienStand, setMedienStand] = useState(0);
  const [ort, setOrt] = useState<Ort | null>(ORTE[location.hash] ?? null);
  const [sicht, setSicht] = useState<Sicht>(location.hash === '#ablauf' ? 'ablauf' : 'uebersicht');
  const [wahl, setWahl] = useState<string | null>(null);
  const [frisch, setFrisch] = useState<string | null>(null);
  const [listenWahl, setListenWahl] = useState<string | null>(null);
  const [vorlagenWahl, setVorlagenWahl] = useState<string | null>(null);
  const [vorlagenDialog, setVorlagenDialog] = useState<VorlagenDialog | null>(null);
  const [dialog, setDialog] = useState<'produktion' | 'grafik' | null>(null);
  const [seite, setSeite] = useState<Seite>('produktion');
  const [importDateien, setImportDateien] = useState<File[] | null>(null);
  const [frage, setFrage] = useState<(Frage & { antwort: (ja: boolean) => void }) | null>(null);
  const [meldungen, setMeldungen] = useState<Meldung[]>([]);
  const [versatz, setVersatz] = useState(0);
  const [verlauf, setVerlauf] = useState<VerlaufStand>({ zurueck: null, vor: null });
  const [zieht, setZieht] = useState(false);
  const zaehler = useRef(0);
  const stand = useRef<ZustandNachricht | null>(null);
  /** Gerade läuft „Rückgängig“ oder „Wiederholen“. */
  const imVerlauf = useRef(false);
  const verlaufStand = useRef<VerlaufStand>(verlauf);
  const verlaufSchlange = useRef<Promise<unknown>>(Promise.resolve());
  const listenSchlange = useRef<Promise<unknown>>(Promise.resolve());

  const uebernehmeZustand = (n: ZustandNachricht) => {
    stand.current = n;
    setZustand(n);
  };

  const melde = useCallback((text: string, art: Meldung['art'] = 'fehler') => {
    const id = ++zaehler.current;
    setMeldungen((m) => [...m.filter((x) => x.text !== text), { id, art, text }].slice(-4));
    setTimeout(() => setMeldungen((m) => m.filter((x) => x.id !== id)), art === 'fehler' ? 12000 : 4000);
  }, []);
  const tu = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return true;
      } catch (e) {
        melde(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [melde],
  );
  const fragen = useCallback(
    (f: Frage) =>
      new Promise<boolean>((ok) =>
        setFrage({
          ...f,
          antwort: (ja) => {
            setFrage(null);
            ok(ja);
          },
        }),
      ),
    [],
  );

  const ladeProduktionen = useCallback(() => tu(async () => setProduktionen(await holen<ProduktionKurz[]>('/api/produktionen'))), [tu]);

  useEffect(
    () =>
      liveVerbindung((n: ServerNachricht) => {
        if (n.art === 'zustand') {
          uebernehmeZustand(n);
          // Kleine Schwankungen der Übertragung zählen nicht, sonst ändern sich alle Vorschaubilder mit Uhr ständig.
          setVersatz((alt) => {
            const neu = n.serverZeit - Date.now();
            return Math.abs(neu - alt) > 500 ? neu : alt;
          });
        } else if (n.art === 'pegel') meldePegel(n.werte);
        else if (n.art === 'ausgaben') setAusgaben(n);
        else if (n.art === 'updates') setUpdates(n);
        else if (n.art === 'verlauf') setVerlauf((verlaufStand.current = n));
        else if (n.art === 'notfall') setNotfall(n);
        else if (n.art === 'vorlagenfehler') melde(`Vorlage „${n.vorlage}“ (Ebene ${n.ebene}): ${n.text}`);
      }, setVerbunden),
    [melde],
  );
  // Die Verbindung endet auch, wenn der Zugang für dieses Gerät am Grafik-PC ausgeschaltet wurde.
  useEffect(() => {
    if (!verbunden && stand.current) void pruefeZugang();
  }, [verbunden]);
  // Auch nach einem Neustart des Programms: Adressen und Produktionen können sich geändert haben.
  useEffect(() => {
    if (!verbunden) return;
    void tu(async () => setInfo(await holen<Info>('/api/info')));
  }, [verbunden, tu]);

  const produktion = zustand?.produktion ?? null;
  const produktionId = produktion?.id ?? null;
  const reserve = zustand?.rolle === 'reserve';
  const vorlagenStand = zustand?.vorlagenStand;

  // Andere Bedienplätze und der Import können Produktionen anlegen, deshalb bei jedem Öffnen neu laden.
  useEffect(() => {
    if (!verbunden || dialog !== 'produktion') return;
    void ladeProduktionen();
    // Inzwischen kann das Programmfenster auf einem anderen Bildschirm liegen oder NDI installiert worden sein.
    if (ausgaben) void tu(async () => setAusgaben(await holen<AusgabenStand>('/api/ausgaben')));
  }, [verbunden, dialog, produktionId, ladeProduktionen]);

  useEffect(() => {
    if (!produktionId) return setMedien([]);
    void tu(async () => setMedien(await holen<string[]>(`/api/produktionen/${encodeURIComponent(produktionId)}/medien`)));
  }, [produktionId, vorlagenStand, zustand?.medienStand, medienStand, tu]);

  // Vorlagen, die ohne Zutun dazukommen, zum Beispiel von Claude Code. Eigene Importe melden sich in ihrem Dialog.
  const bekannt = useRef<{ produktion: string | null; vorlagen: Set<string> }>({ produktion: null, vorlagen: new Set() });
  useEffect(() => {
    const alt = bekannt.current;
    const vorlagen = produktion?.vorlagen.filter((v) => v.vorlage) ?? [];
    bekannt.current = { produktion: produktionId, vorlagen: new Set(vorlagen.map((v) => v.id)) };
    if (alt.produktion !== produktionId || importDateien || vorlagenDialog || imVerlauf.current) return;
    const neu = vorlagen.filter((v) => !alt.vorlagen.has(v.id));
    if (neu.length) melde(neu.length === 1 ? `Neue Vorlage: „${neu[0]!.vorlage!.name}“` : `${neu.length} neue Vorlagen.`, 'info');
  }, [produktionId, vorlagenStand]);

  // Ein Notfall-PC lässt nichts bearbeiten. Übernimmt er, geht es dort weiter, wo die Sendung läuft.
  const warReserve = useRef(false);
  useEffect(() => {
    if (reserve) {
      setDialog(null);
      setImportDateien(null);
      setVorlagenDialog(null);
    } else if (warReserve.current && stand.current?.ebenen.length) setOrt((alt) => (alt?.bereich === 'live' ? alt : ORTE['#live']!));
    warReserve.current = reserve;
  }, [reserve]);

  // Beim Start: Läuft schon etwas, geht es direkt in die Regie.
  useEffect(() => {
    if (zustand && !ort) setOrt(zustand.ebenen.length ? ORTE['#live']! : VORBEREITEN);
  }, [zustand, ort]);
  useEffect(() => {
    if (!ort) return;
    if (ort.bereich === 'live') setSicht(ort.sicht);
    const hash = Object.keys(ORTE).find((h) => JSON.stringify(ORTE[h]) === JSON.stringify(ort))!;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }, [ort]);
  useEffect(() => {
    const wechsel = () => ORTE[location.hash] && setOrt(ORTE[location.hash]!);
    addEventListener('hashchange', wechsel);
    return () => removeEventListener('hashchange', wechsel);
  }, []);

  // Nach einem Mausklick den Knopf loslassen, damit die Leertaste danach "Weiter" auslöst und nicht den Knopf.
  useEffect(() => {
    const klick = (e: MouseEvent) => e.detail > 0 && (e.target as Element).closest?.('button')?.blur();
    addEventListener('click', klick);
    return () => removeEventListener('click', klick);
  }, []);

  const eintrag = produktion?.eintraege.find((e) => e.id === wahl) ?? produktion?.eintraege[0] ?? null;
  const vorlage = produktion?.vorlagen.find((v) => v.id === vorlagenWahl) ?? produktion?.vorlagen[0] ?? null;
  const liste = produktion?.listen.find((l) => l.id === listenWahl) ?? produktion?.listen[0] ?? null;

  const d = useMemo<Dienste | null>(() => {
    if (!zustand || !produktion) return null;
    const dienste: Dienste = {
      zustand,
      produktion,
      ausgaben,
      versatz,
      medien,
      melde,
      tu,
      fragen,
      merkeEintrag: (e: Eintrag) => {
        const s = stand.current;
        if (s?.produktion) uebernehmeZustand({ ...s, produktion: { ...s.produktion, eintraege: s.produktion.eintraege.map((x) => (x.id === e.id ? e : x)) } });
      },
      aendereListe: (id, fn) => {
        const lauf = listenSchlange.current.then(() =>
          tu(async () => {
            const alt = stand.current?.produktion?.listen.find((l) => l.id === id) ?? { name: id, eintraege: [] };
            const { name, eintraege } = fn({ name: alt.name, eintraege: alt.eintraege });
            const neu = await aendern<Liste>(`/api/listen/${encodeURIComponent(id)}`, { name, eintraege });
            const s = stand.current;
            if (s?.produktion) uebernehmeZustand({ ...s, produktion: { ...s.produktion, listen: [...s.produktion.listen.filter((l) => l.id !== id), neu].sort((a, b) => a.name.localeCompare(b.name, 'de')) } });
          }),
        );
        listenSchlange.current = lauf;
        return lauf;
      },
      bilderHochladen: async (dateien, ordner) => {
        const fertig: { name: string; pfad: string }[] = [];
        for (const datei of dateien) {
          await tu(async () => {
            const { pfad } = await ladeHoch<{ pfad: string }>(`/api/produktionen/${encodeURIComponent(produktion.id)}/medien?ordner=${encodeURIComponent(ordner)}&name=${encodeURIComponent(datei.name)}`, datei);
            fertig.push({ name: dateiStamm(datei.name), pfad });
          });
        }
        if (fertig.length) setMedienStand((n) => n + 1);
        return fertig;
      },
      videoHochladen: async (datei, onStand, abbruch) =>
        (await ladeHochMitStand<{ pfad: string }>(`/api/produktionen/${encodeURIComponent(produktion.id)}/videos?name=${encodeURIComponent(datei.name)}`, datei, onStand, abbruch)).pfad,
      legeMaz: async (video) => {
        let neu: string | null = null;
        await tu(async () => {
          neu = (await senden<{ id: string }>('/api/eintraege', { vorlage: MAZ_ID, daten: { ...startwerte(MAZ_VORLAGE), video } })).id;
          setWahl(neu);
        });
        return neu;
      },
      zeigeTon: () => {
        setSeite('ton');
        setDialog('produktion');
      },
      logosHochladen: async (dateien, id, onStand) => {
        const neu: Pick<ListenEintrag, 'name' | 'bild' | 'video'>[] = [];
        for (const [i, datei] of dateien.entries()) {
          if (istVideo(datei)) await tu(async () => void neu.push({ name: dateiStamm(datei.name), bild: '', video: await dienste.videoHochladen(datei, (a) => onStand?.((i + a) / dateien.length)) }));
          else for (const b of await dienste.bilderHochladen([datei], id)) neu.push({ name: b.name, bild: b.pfad });
          onStand?.((i + 1) / dateien.length);
        }
        if (!neu.length) return 0;
        const ok = await dienste.aendereListe(id, (l) => ({
          name: { sponsoren: 'Sponsoren', werbung: 'Werbung' }[l.name] ?? l.name,
          eintraege: [...l.eintraege, ...neu.map((b) => ({ id: '', text: '', aktiv: true, ...b }))],
        }));
        return ok ? neu.length : 0;
      },
      legeAusVorlagen: async (ids) => {
        const p = stand.current?.produktion;
        if (!p) return;
        let erste: string | null = null;
        for (const id of ids) {
          const v = vorlageVon(p, id);
          if (!v) continue;
          const ok = await tu(async () => {
            const r = await senden<{ id: string }>('/api/eintraege', { vorlage: id, daten: startwerte(v), imAblauf: startetImAblauf(v) });
            erste ??= r.id;
          });
          if (!ok) break;
        }
        if (erste) setWahl(erste);
      },
      waehleProduktion: async (id) => {
        if (id === stand.current?.produktion?.id) return true;
        if (stand.current?.ebenen.length && !(await fragen({ titel: 'Produktion wechseln?', text: 'Beim Wechsel verschwinden alle Grafiken von der Sendung.', ja: 'Wechseln, alles ausblenden' }))) return false;
        return tu(() => senden('/api/sendung/produktion', { id }));
      },
      zeigeLogos: (id) => {
        setListenWahl(id);
        setOrt(ORTE['#logos']!);
      },
      zeigeVorlage: (id) => {
        setDialog(null);
        setVorlagenWahl(id);
        setOrt(ORTE['#vorlagen']!);
      },
      richteEin: (vorlage) => setVorlagenDialog({ art: 'einrichten', vorlage }),
      neuesVideo: (dateien) => setVorlagenDialog({ art: 'video', dateien }),
      importiere: setImportDateien,
    };
    return dienste;
  }, [zustand, produktion, versatz, medien, melde, tu, fragen, ladeProduktionen]);

  /** Einen Schritt zurück oder wieder vor. Danach ist zu sehen, was sich geändert hat. */
  const geheImVerlauf = (richtung: Richtung) => {
    // Wer schnell mehrmals drückt, geht auch mehrere Schritte.
    verlaufSchlange.current = verlaufSchlange.current.then(() => einSchritt(richtung));
  };
  const einSchritt = async (richtung: Richtung) => {
    imVerlauf.current = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
    await tu(async () => {
      if (!(await sichereAlle())) return;
      await listenSchlange.current;
      await allesAngekommen();
      if (!verlaufStand.current[richtung]) return;
      const r = await senden<{ text: string; eintrag?: string; liste?: string; vorlage?: string }>(`/api/verlauf/${richtung}`);
      vergissAlle();
      if (r.eintrag) {
        setWahl(r.eintrag);
        setOrt(VORBEREITEN);
      } else if (r.liste) d?.zeigeLogos(r.liste);
      else if (r.vorlage) d?.zeigeVorlage(r.vorlage);
      melde(`${richtung === 'zurueck' ? 'Rückgängig gemacht' : 'Wiederholt'}: ${r.text}`, 'info');
    });
    imVerlauf.current = false;
  };
  useVerlaufTasten(ort?.bereich === 'vorbereiten' && verbunden && !reserve, geheImVerlauf);

  // Dateien lassen sich überall ablegen. In der Ansicht "Logos" landen Bilder direkt in der offenen Liste.
  const ablegen = useRef<(dateien: File[]) => void>(() => {});
  ablegen.current = (dateien) => {
    if (!d || reserve || !verbunden || !dateien.length) return;
    const inLogos = ort?.bereich === 'vorbereiten' && ort.teil === 'logos' && liste && !liste.fehler.length;
    if (inLogos && !importDateien && dateien.every((x) => /\.(png|jpe?g|svg|webp|gif|avif)$/i.test(x.name) || (istVideo(x) && spieltVideos(d.produktion, liste.id)))) void d.logosHochladen(dateien, liste.id);
    else {
      setVorlagenDialog((x) => (x?.art === 'claude' || x?.art === 'uebernehmen' ? null : x));
      setImportDateien(dateien);
    }
  };
  useEffect(() => {
    const mitDateien = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const drueber = (e: DragEvent) => {
      if (!mitDateien(e)) return;
      e.preventDefault();
      setZieht(true);
    };
    const raus = (e: DragEvent) => !e.relatedTarget && setZieht(false);
    const los = (e: DragEvent) => {
      if (!mitDateien(e)) return;
      e.preventDefault();
      setZieht(false);
      ablegen.current([...(e.dataTransfer?.files ?? [])]);
    };
    addEventListener('dragover', drueber);
    addEventListener('dragleave', raus);
    addEventListener('drop', los);
    return () => {
      removeEventListener('dragover', drueber);
      removeEventListener('dragleave', raus);
      removeEventListener('drop', los);
    };
  }, []);

  const legeAn = (vorlage: string) => {
    const v = produktion && vorlageVon(produktion, vorlage);
    if (!v) return;
    void tu(async () => {
      const { id } = await senden<{ id: string }>('/api/eintraege', { vorlage, daten: startwerte(v), imAblauf: startetImAblauf(v) });
      setDialog(null);
      setFrisch(id);
      setWahl(id);
    });
  };

  const oeffne = (s: Seite) => {
    setSeite(s);
    setDialog('produktion');
  };
  const anzahl = zustand?.ebenen.length ?? 0;
  const getrennt = !verbunden && !!zustand;
  const fehlt = ausgaben?.bildschirme.find((b) => b.art && !b.angeschlossen);
  const live = ort?.bereich === 'live';
  const teil = ort?.bereich === 'vorbereiten' ? ort.teil : 'grafiken';

  return (
    <DiensteKontext.Provider value={d}>
      <header class="kopf">
        <button class="prod" title="Produktion und Ausgabe" onClick={() => oeffne(reserve ? 'notfall' : 'produktion')} disabled={!zustand}>
          <span class="logo">
            <img src="/logo.png" alt="" />
          </span>
          <span class="n">{produktion?.name ?? 'Grafiktool'}</span>
        </button>
        {produktion && !reserve && (
          <div class="wahl" role="tablist" aria-label="Bereich">
            <button role="tab" aria-selected={!live} onClick={() => setOrt(VORBEREITEN)}>
              Vorbereiten
            </button>
            <button role="tab" aria-selected={live} onClick={() => setOrt({ bereich: 'live', sicht })}>
              Live
            </button>
          </div>
        )}
        <div class="rechts">
          {!getrennt && fehlt && (
            <button class="warnung" title="Hier fehlt die Ausgabe. Sobald der Bildschirm wieder angeschlossen ist, geht sie weiter." onClick={() => oeffne('bildschirme')}>
              „{fehlt.name}“ nicht angeschlossen
            </button>
          )}
          {!getrennt && zustand?.ton.fehler && (
            <button class="warnung" title={zustand.ton.fehler} onClick={() => oeffne('ton')}>
              Tongerät fehlt
            </button>
          )}
          {!getrennt && ausgaben?.sdi.geraet && ausgaben.sdi.fehler && (
            <button class="warnung" title={ausgaben.sdi.fehler} onClick={() => oeffne('sdi')}>
              SDI läuft nicht
            </button>
          )}
          {!getrennt && ausgaben?.ndi.an && ausgaben.ndi.fehler && (
            <button class="warnung" title={ausgaben.ndi.fehler} onClick={() => oeffne('ndi')}>
              NDI läuft nicht
            </button>
          )}
          {!getrennt && !reserve && notfall?.partner && !notfall.verbunden && !notfall.konflikt && (
            <button class="warnung" title={`Fällt dieser PC aus, kann „${notfall.partner.name}“ gerade nicht übernehmen.`} onClick={() => oeffne('notfall')}>
              Notfall-PC fehlt
            </button>
          )}
          {!getrennt && updates?.neu && (reserve || anzahl === 0) && (
            <button class="warnung" onClick={() => oeffne('updates')}>
              Version {updates.neu.version} ist da
            </button>
          )}
          {getrennt ? <span>Keine Verbindung</span> : reserve ? <span class="leise">Sendet nicht</span> : zustand ? <span class={anzahl ? 'sendet' : 'leise'}>{anzahl ? `${anzahl} auf Sendung` : 'Nichts auf Sendung'}</span> : <span class="leise">Verbinde …</span>}
          {zustand && <Uhr versatz={versatz} />}
        </div>
      </header>

      {getrennt && (
        <div class="getrennt" role="alert">
          <p>Die Verbindung zum Grafiktool ist unterbrochen und wird von selbst wiederhergestellt. Was auf Sendung ist, bleibt stehen.</p>
          {notfall?.partner && (
            <a class="knopf" href={`http://${notfall.partner.adressen[0]}/`}>
              Zu „{notfall.partner.name}“ wechseln
            </a>
          )}
        </div>
      )}
      {!getrennt && notfall?.konflikt && <BeideSenden notfall={notfall} tu={tu} />}

      <div class="flaeche" inert={!verbunden}>
        {zustand && reserve && notfall?.partner && <Mitlaufen notfall={notfall} zustand={zustand} versatz={versatz} info={info} tu={tu} fragen={fragen} />}

        {zustand && !produktion && !reserve && (
          <section class="leer">
            <h1>Lege eine Produktion an</h1>
            <p class="leise">Eine Produktion ist ein eigener Satz aus Grafiken, Logos und Vorlagen für eine Veranstaltung.</p>
            <button class="knopf haupt" onClick={() => oeffne('produktion')}>
              Neue Produktion
            </button>
            {info?.amGrafikPc && (
              <button class="knopf" onClick={() => oeffne('notfall')}>
                Als Notfall-PC einrichten
              </button>
            )}
          </section>
        )}

        {d && produktion && !reserve && live && <Live sicht={sicht} onSicht={(s) => setOrt({ bereich: 'live', sicht: s })} />}

        {d && produktion && !reserve && !live && (
          <main id="vor">
            <section class="liste">
              <div class="reiter" role="tablist" aria-label="Vorbereiten">
                <button role="tab" aria-selected={teil === 'grafiken'} onClick={() => setOrt(VORBEREITEN)}>
                  Grafiken
                </button>
                <button role="tab" aria-selected={teil === 'logos'} onClick={() => setOrt(ORTE['#logos']!)}>
                  Logos
                </button>
                <button role="tab" aria-selected={teil === 'vorlagen'} onClick={() => setOrt(ORTE['#vorlagen']!)}>
                  Vorlagen
                </button>
              </div>
              {teil === 'grafiken' && <GrafikListe wahl={eintrag?.id ?? null} onWahl={setWahl} onNeu={() => setDialog('grafik')} />}
              {teil === 'logos' && <ListenAuswahl wahl={liste?.id ?? null} onWahl={setListenWahl} />}
              {teil === 'vorlagen' && <VorlagenListe wahl={vorlage?.id ?? null} onWahl={setVorlagenWahl} onNeu={() => setVorlagenDialog({ art: 'claude' })} onUebernehmen={() => setVorlagenDialog({ art: 'uebernehmen' })} />}
              <footer>
                <button class="knopf still" onClick={() => setImportDateien([])}>
                  Importieren
                </button>
                <VerlaufKnoepfe stand={verlauf} onLos={geheImVerlauf} />
              </footer>
            </section>
            {teil === 'grafiken' &&
              (eintrag ? (
                <Bearbeiten key={eintrag.id} eintrag={eintrag} frisch={frisch === eintrag.id} onWahl={setWahl} />
              ) : (
                <section class="leer">
                  <h1>Noch keine Grafik vorbereitet</h1>
                  {produktion.vorlagen.some((v) => v.vorlage) ? (
                    <>
                      <p class="leise">Wähle eine Vorlage und fülle sie aus. Oder lege aus jeder Vorlage gleich eine Grafik an und ändere danach die Texte.</p>
                      <div class="nebeneinander knoepfe">
                        <button class="knopf haupt" onClick={() => setDialog('grafik')}>
                          Neue Grafik
                        </button>
                        <button class="knopf" onClick={() => void d.legeAusVorlagen(produktion.vorlagen.filter((v) => v.vorlage).map((v) => v.id))}>
                          Aus jeder Vorlage eine anlegen
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p class="leise">Dafür braucht die Produktion eine Vorlage. Lass dir eine von Claude bauen oder importiere ein Grafikpaket.</p>
                      <div class="nebeneinander knoepfe">
                        <button class="knopf haupt" onClick={() => setVorlagenDialog({ art: 'claude' })}>
                          Mit Claude erstellen
                        </button>
                        <button class="knopf" onClick={() => setVorlagenDialog({ art: 'uebernehmen' })}>
                          Aus anderer Produktion
                        </button>
                        <button class="knopf" onClick={() => setImportDateien([])}>
                          Importieren
                        </button>
                      </div>
                    </>
                  )}
                  {[...produktion.fehler, ...produktion.ablaufFehler].map((f) => (
                    <p key={f}>{f}</p>
                  ))}
                </section>
              ))}
            {teil === 'vorlagen' &&
              (vorlage ? (
                <VorlagenAnsicht
                  key={vorlage.id}
                  info={vorlage}
                  onClaude={() => setVorlagenDialog({ art: 'claude', vorlage: vorlage.id })}
                  onEinrichten={() => setVorlagenDialog({ art: 'einrichten', vorlage: vorlage.id })}
                  onVideo={() => setVorlagenDialog({ art: 'video', vorlage: vorlage.id })}
                  onGrafik={() => {
                    legeAn(vorlage.id);
                    setOrt(VORBEREITEN);
                  }}
                />
              ) : (
                <section class="leer">
                  <h1>Noch keine Vorlagen</h1>
                  <p class="leise">Eine Vorlage ist das Aussehen einer Grafik, die Texte füllst du später aus. Lass dir eine von Claude bauen, hole sie aus einer anderen Produktion oder importiere, was du schon hast.</p>
                </section>
              ))}
            {teil === 'logos' &&
              (liste ? (
                <LogoListe key={liste.id} liste={liste} onWeg={() => setListenWahl(null)} />
              ) : (
                <section class="leer">
                  <h1>Noch keine Logos</h1>
                  <p class="leise">Lege links eine Liste an, zum Beispiel „Sponsoren“. Oder zieh Logos einfach in dieses Fenster.</p>
                </section>
              ))}
          </main>
        )}
      </div>

      {zieht && !importDateien && <div class="abwurf">Zum Importieren loslassen</div>}

      {d && dialog === 'grafik' && (
        <NeueGrafik
          onWahl={legeAn}
          onZu={() => setDialog(null)}
          onImport={() => {
            setDialog(null);
            setImportDateien([]);
          }}
        />
      )}
      {d && importDateien && <Importieren start={importDateien} onZu={() => setImportDateien(null)} onVorbereiten={() => setOrt(VORBEREITEN)} />}
      {d && vorlagenDialog?.art === 'claude' && (
        <MitClaude
          vorlage={produktion?.vorlagen.find((v) => v.id === vorlagenDialog.vorlage)}
          onZu={() => setVorlagenDialog(null)}
          onFertig={(e) => {
            if (e.art === 'einrichten') return setVorlagenDialog({ art: 'einrichten', vorlage: e.vorlage });
            setVorlagenDialog(null);
            if (e.art === 'vorlagen') d.zeigeVorlage(e.vorlagen[0]!);
          }}
        />
      )}
      {d && vorlagenDialog?.art === 'uebernehmen' && (
        <Uebernehmen
          onZu={() => setVorlagenDialog(null)}
          onFertig={(ids) => {
            setVorlagenDialog(null);
            d.zeigeVorlage(ids[0]!);
          }}
        />
      )}
      {d && (vorlagenDialog?.art === 'einrichten' || vorlagenDialog?.art === 'video') && (
        <VorlageAnlegen
          key={vorlagenDialog.vorlage ?? 'neu'}
          auftrag={vorlagenDialog}
          onZu={() => {
            setVorlagenDialog(null);
            if (vorlagenDialog.vorlage) d.zeigeVorlage(vorlagenDialog.vorlage);
          }}
          onFertig={(id) => {
            setVorlagenDialog(null);
            d.zeigeVorlage(id);
          }}
        />
      )}
      {dialog === 'produktion' && zustand && (
        <ProduktionDialog
          seite={seite}
          onSeite={setSeite}
          produktion={produktion}
          produktionen={produktionen}
          info={info}
          ausgaben={ausgaben}
          ton={zustand.ton}
          updates={updates}
          notfall={notfall}
          versatz={versatz}
          aufSendung={!reserve && anzahl > 0}
          fragen={fragen}
          onWahl={async (id) => {
            if (d ? await d.waehleProduktion(id) : await tu(() => senden('/api/sendung/produktion', { id }))) setDialog(null);
          }}
          onAnlegen={async (name, aufloesung, art, ordner) => {
            if (anzahl > 0 && !(await fragen({ titel: 'Jetzt anlegen?', text: 'Die neue Produktion wird sofort geöffnet. Dabei verschwinden alle Grafiken von der Sendung.', ja: 'Anlegen, alles ausblenden' }))) return;
            await senden('/api/produktionen', { name, aufloesung, art, ordner: ordner ?? undefined });
            setDialog(null);
            setOrt(VORBEREITEN);
          }}
          onAendern={async (name, aufloesung) => {
            if (!produktion) return;
            await aendern(`/api/produktionen/${encodeURIComponent(produktion.id)}`, { name, aufloesung });
            await ladeProduktionen();
            melde('Gespeichert.', 'info');
          }}
          onArchiv={(p, archiviert) =>
            void tu(async () => {
              await aendern(`/api/produktionen/${encodeURIComponent(p.id)}`, { archiviert });
              await ladeProduktionen();
              melde(archiviert ? `„${p.name}“ liegt jetzt im Archiv.` : `„${p.name}“ ist wieder in der Liste.`, 'info');
            })
          }
          zieht={umzug}
          onOrte={() => void ladeProduktionen()}
          onVerschieben={async (p, ordner) => {
            setUmzug(p.name);
            await tu(async () => {
              await senden(`/api/produktionen/${encodeURIComponent(p.id)}/verschieben`, { ordner });
              melde(`„${p.name}“ ist verschoben.`, 'info');
            });
            await ladeProduktionen();
            setUmzug(null);
          }}
          onLoeschen={async (p) => {
            if (p.fehlt) {
              if (!(await fragen({ titel: `„${p.name}“ aus der Liste nehmen?`, text: `Ihr Ordner in „${p.ordner}“ ist gerade nicht erreichbar. Die Dateien dort bleiben unverändert.`, ja: 'Aus der Liste nehmen' }))) return;
              await tu(() => loeschen(`/api/produktionen/${encodeURIComponent(p.id)}`));
              return void ladeProduktionen();
            }
            const text = info?.papierkorb
              ? 'Alle Grafiken, Vorlagen, Bilder und Videos dieser Produktion kommen in den Papierkorb des Grafik-PCs.'
              : 'Alle Grafiken, Vorlagen, Bilder und Videos dieser Produktion werden gelöscht. Das lässt sich nicht rückgängig machen.';
            if (!(await fragen({ titel: `Produktion „${p.name}“ löschen?`, text, ja: 'Löschen' }))) return;
            await tu(async () => {
              await loeschen(`/api/produktionen/${encodeURIComponent(p.id)}`);
              await ladeProduktionen();
              melde(`„${p.name}“ ist gelöscht.`, 'info');
            });
          }}
          onNeuEinlesen={() =>
            void tu(async () => {
              await senden('/api/sendung/neu-einlesen');
              await ladeProduktionen();
              melde('Vorlagen neu eingelesen.', 'info');
            })
          }
          onOrdner={() => void tu(() => senden('/api/ordner-oeffnen', { produktion: produktionId }))}
          onKopieren={(url) => void kopieren(url).then((ok) => melde(ok ? 'Adresse kopiert.' : 'Kopieren hat nicht geklappt.', ok ? 'info' : 'fehler'))}
          onZu={() => setDialog(null)}
          tu={tu}
        />
      )}
      {frage && <Rueckfrage key={frage.titel} frage={frage} onAntwort={frage.antwort} />}

      <Meldungen liste={meldungen} onWeg={(id) => setMeldungen((x) => x.filter((y) => y.id !== id))} />
    </DiensteKontext.Provider>
  );
}

function VorlageAnlegen({ auftrag, ...rest }: { auftrag: Exclude<VorlagenDialog, { art: 'claude' | 'uebernehmen' }>; onZu: () => void; onFertig: (id: string) => void }) {
  return auftrag.art === 'einrichten' ? <Einrichten id={auftrag.vorlage} {...rest} /> : <VideoDialog dateien={auftrag.dateien} vorlage={auftrag.vorlage} {...rest} />;
}

/** Kurze Meldungen unten im Bild. Als Popover, damit sie auch über einem offenen Dialog zu sehen sind. */
function Meldungen({ liste, onWeg }: { liste: Meldung[]; onWeg: (id: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const x = el.current;
    if (!x?.showPopover) return;
    if (x.matches(':popover-open')) x.hidePopover();
    if (liste.length) x.showPopover();
  }, [liste]);
  return (
    <div class="meldungen" role="status" popover="manual" ref={el} hidden={!liste.length}>
      {liste.map((m) => (
        <button key={m.id} class={`hinweis ${m.art}`} title="Schließen" onClick={() => onWeg(m.id)}>
          {m.text}
        </button>
      ))}
    </div>
  );
}

render(<Sperre>{(pruefeZugang) => <App pruefeZugang={pruefeZugang} />}</Sperre>, document.getElementById('app')!);
