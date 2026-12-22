// Zugang von anderen Geräten: Sperrbildschirm mit PIN-Eingabe, und am Grafik-PC die Einstellung dazu.

import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import type { Zugang, ZugriffEinstellung, ZugriffModus } from '../kern/typen.ts';
import { Kommit } from './felder.tsx';
import { ApiFehler, holen, senden } from './verbindung.ts';

/** Zeigt die Bedienoberfläche nur, wenn dieses Gerät bedienen darf. */
export function Sperre({ children }: { children: (pruefe: () => Promise<void>) => ComponentChildren }) {
  const [zugang, setZugang] = useState<Zugang | null>(null);
  const [pin, setPin] = useState('');
  const [fehler, setFehler] = useState('');

  const pruefe = async () => {
    // Ist der Grafik-PC nicht erreichbar, zeigt die Oberfläche das selbst an.
    const z = await holen<Zugang>('/api/zugang').catch(() => null);
    setZugang((alt) => z ?? alt ?? { grund: null });
  };
  useEffect(() => void pruefe(), []);
  const grund = zugang?.grund;
  // Wird der Zugang am Grafik-PC wieder eingeschaltet, geht es hier von selbst weiter.
  useEffect(() => {
    if (!grund) return;
    const timer = setInterval(() => void pruefe(), 5000);
    return () => clearInterval(timer);
  }, [grund]);

  const anmelden = async (e: Event) => {
    e.preventDefault();
    try {
      setZugang(await senden<Zugang>('/api/zugang', { pin }));
      setFehler('');
    } catch (x) {
      setFehler(x instanceof ApiFehler && x.daten.grund === 'pin' ? 'Diese PIN stimmt nicht.' : (x as Error).message);
    }
    setPin('');
  };

  if (!zugang) return null;
  if (!grund) return <>{children(pruefe)}</>;
  return (
    <main class="sperre">
      <img src="/logo.png" alt="" />
      {grund === 'aus' ? (
        <>
          <h1>Bedienung ausgeschaltet</h1>
          <p class="leise">Am Grafik-PC ist die Bedienung von anderen Geräten ausgeschaltet. Einschalten lässt sie sich dort mit einem Klick auf den Namen der Produktion oben links.</p>
        </>
      ) : (
        <form onSubmit={(e) => void anmelden(e)}>
          <h1>PIN eingeben</h1>
          <p class="leise">Sie steht am Grafik-PC. Klick dort oben links auf den Namen der Produktion.</p>
          <input aria-label="PIN" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus value={pin} onInput={(e) => setPin(e.currentTarget.value)} />
          {fehler && <p role="alert">{fehler}</p>}
          <button class="knopf haupt" disabled={pin.length < 4}>
            Verbinden
          </button>
        </form>
      )}
    </main>
  );
}

export const MODI: { modus: ZugriffModus; name: string; text: string }[] = [
  { modus: 'frei', name: 'Frei', text: 'Jedes Gerät im selben Netzwerk kann die Grafiken bedienen.' },
  { modus: 'pin', name: 'Mit PIN', text: 'Andere Geräte fragen beim ersten Öffnen nach der PIN.' },
  { modus: 'aus', name: 'Aus', text: 'Nur dieser PC kann die Grafiken bedienen. OBS und vMix auf anderen PCs zeigen sie weiter an.' },
];

/** Einstellung am Grafik-PC, wer von anderen Geräten aus bedienen darf. */
export function ZugriffWahl({ stand, onSetze }: { stand: ZugriffEinstellung; onSetze: (roh: Partial<ZugriffEinstellung>) => void }) {
  return (
    <div class="zugriff">
      <div class="wahl" role="radiogroup" aria-label="Bedienung von anderen Geräten">
        {MODI.map((m) => (
          <button key={m.modus} role="radio" aria-checked={m.modus === stand.modus} onClick={() => onSetze({ modus: m.modus })}>
            {m.name}
          </button>
        ))}
      </div>
      {stand.modus === 'pin' && (
        <label class="pin">
          PIN
          <Kommit type="text" inputMode="numeric" maxLength={8} wert={stand.pin} title="4 bis 8 Ziffern. Eine neue PIN meldet alle anderen Geräte ab." onFertig={(pin) => onSetze({ pin })} />
        </label>
      )}
      <p class="leise klein">{MODI.find((m) => m.modus === stand.modus)!.text}</p>
    </div>
  );
}

/** QR-Code als Vektorbild, damit er auf jedem Bildschirm scharf ist. */
export function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let pfad = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) pfad += `M${x} ${y}h1v1h-1z`;
  return (
    <svg class="qr" viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label={`QR-Code für ${text}`} shapeRendering="crispEdges">
      <path d={`M-4 -4h${n + 8}v${n + 8}h-${n + 8}z`} fill="#fff" />
      <path d={pfad} fill="#000" />
    </svg>
  );
}
