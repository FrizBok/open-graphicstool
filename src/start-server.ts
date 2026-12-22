// Startet den Kern ohne Programmfenster. Für Tests, Linux und zum Ausprobieren:
//   node dist/server.cjs --produktionen ./Produktionen --port 8090

import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { starteKern } from './kern/server.ts';
import { beigabenIn, STANDARD_PORT, standardOrdner } from './kern/orte.ts';

const { values } = parseArgs({
  options: {
    produktionen: { type: 'string' },
    port: { type: 'string' },
    host: { type: 'string' },
    einstellungen: { type: 'string' },
    /** Name dieses PCs für den Notfall-PC, sonst der Name im System. */
    name: { type: 'string' },
    'ohne-beispiele': { type: 'boolean' },
    'beispiel-produktion': { type: 'boolean' },
  },
});

async function main(): Promise<void> {
  const ordner = standardOrdner(os.homedir());
  const kern = await starteKern({
    produktionenOrdner: path.resolve(values.produktionen ?? ordner.produktionen),
    oberflaecheOrdner: path.join(__dirname, 'oberflaeche'),
    beispielOrdner: values['ohne-beispiele'] ? undefined : path.join(__dirname, '..', 'vorlagen-beispiele'),
    beigaben: beigabenIn(__dirname),
    beispielProduktion: values['beispiel-produktion'] ?? false,
    einstellungenDatei: values.einstellungen ? path.resolve(values.einstellungen) : undefined,
    port: values.port !== undefined ? Number(values.port) : STANDARD_PORT,
    host: values.host ?? '0.0.0.0',
    version: __VERSION__,
    pcName: values.name,
  });

  console.log(`Offline-Grafiktool ${__VERSION__} läuft.`);
  console.log(`Produktionen: ${kern.produktionen.ordner}`);
  for (const a of kern.info().bedienung) console.log(`Bedienung ${a.name}: ${a.url}`);
  for (const a of kern.info().ausgabe) console.log(`Ausgabe ${a.name}: ${a.url}`);
  console.log(`BEREIT ${kern.port}`);

  const beenden = () => {
    kern.stoppen().finally(() => process.exit(0));
  };
  process.on('SIGINT', beenden);
  process.on('SIGTERM', beenden);
}

main().catch((e: unknown) => {
  console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Der Port ist belegt. Läuft das Grafiktool schon?' : e);
  process.exit(1);
});
