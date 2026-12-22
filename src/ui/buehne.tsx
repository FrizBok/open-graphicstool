// Fläche in Sendeauflösung, passend verkleinert. Für Vorschauen, in denen man etwas anklicken oder verschieben kann.

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

export function Buehne({ breite, hoehe, children }: { breite: number; hoehe: number; children: ComponentChildren }) {
  const huelle = useRef<HTMLDivElement>(null);
  const [platz, setPlatz] = useState(0);
  useLayoutEffect(() => {
    const el = huelle.current!;
    setPlatz(el.clientWidth);
    const b = new ResizeObserver(() => setPlatz(el.clientWidth));
    b.observe(el);
    return () => b.disconnect();
  }, []);
  return (
    <div class="bild buehne" ref={huelle} style={{ aspectRatio: `${breite} / ${hoehe}` }}>
      <div style={{ width: `${breite}px`, height: `${hoehe}px`, transform: `scale(${platz / breite})` }}>{children}</div>
    </div>
  );
}

export const EBENEN_WAHL: [number, string][] = [
  [2, 'Bauchbinde oder Einblendung (Ebene 2)'],
  [3, 'Vollbild (Ebene 3)'],
  [1, 'Dauerhaft im Bild, zum Beispiel Spielstand (Ebene 1)'],
  [4, 'Leiste oder Logo über allem (Ebene 4)'],
];
