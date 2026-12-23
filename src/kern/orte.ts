// Wo das Programm seine Daten ablegt.

import path from 'node:path';

export const STANDARD_PORT = 8090;
export const ORDNER_NAME = 'Offline-Grafiktool';

/** Beigaben für neue Vorlagen, wie scripts/build.mjs sie neben das Programm legt. */
export const beigabenIn = (dist: string) => ({
  format: path.join(dist, 'beigaben', 'vorlagenformat.md'),
  schrift: path.join(dist, 'beigaben', 'schrift'),
  video: path.join(dist, 'beigaben', 'video'),
  arten: path.join(dist, 'beigaben', 'arten'),
});

/** Produktionen liegen sichtbar in "Dokumente", damit man sie leicht sichern und kopieren kann. */
export function standardOrdner(dokumente: string): { basis: string; produktionen: string } {
  const basis = path.join(dokumente, ORDNER_NAME);
  return { basis, produktionen: path.join(basis, 'Produktionen') };
}
