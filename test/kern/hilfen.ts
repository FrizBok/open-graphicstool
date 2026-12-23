import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

export const WURZEL = path.resolve(import.meta.dirname, '..', '..');
export const BEISPIELE = path.join(WURZEL, 'vorlagen-beispiele');

export async function tempOrdner(): Promise<{ pfad: string; weg: () => Promise<void> }> {
  const pfad = await fs.mkdtemp(path.join(os.tmpdir(), 'grafiktool-test-'));
  return { pfad, weg: () => fs.rm(pfad, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) };
}

export async function schreibeVorlage(ordner: string, id: string, json: unknown, html = '<!DOCTYPE html><title>t</title>'): Promise<void> {
  const v = path.join(ordner, id);
  await fs.mkdir(v, { recursive: true });
  await fs.writeFile(path.join(v, 'vorlage.json'), typeof json === 'string' ? json : JSON.stringify(json));
  if (html) await fs.writeFile(path.join(v, 'index.html'), html);
}

/** Baut eine ZIP-Datei. Gerade Einträge gepackt, ungerade ungepackt, damit beide Wege geprüft werden. */
export function baueZip(dateien: Record<string, string | Buffer>): Buffer {
  const lokal: Buffer[] = [];
  const zentral: Buffer[] = [];
  let stelle = 0;
  Object.entries(dateien).forEach(([name, inhalt], i) => {
    const roh = Buffer.from(inhalt as string);
    const verfahren = i % 2 === 0 ? 8 : 0;
    const daten = verfahren ? deflateRawSync(roh) : roh;
    const n = Buffer.from(name, 'utf8');
    const gemeinsam = Buffer.alloc(26);
    gemeinsam.writeUInt16LE(20, 0);
    gemeinsam.writeUInt16LE(0x800, 2);
    gemeinsam.writeUInt16LE(verfahren, 4);
    gemeinsam.writeUInt32LE(crc32(roh), 10);
    gemeinsam.writeUInt32LE(daten.length, 14);
    gemeinsam.writeUInt32LE(roh.length, 18);
    gemeinsam.writeUInt16LE(n.length, 22);
    const kopf = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), gemeinsam, n]);
    const ende = Buffer.alloc(14);
    ende.writeUInt32LE(stelle, 10);
    zentral.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), gemeinsam, ende, n]));
    lokal.push(kopf, daten);
    stelle += kopf.length + daten.length;
  });
  const verzeichnis = Buffer.concat(zentral);
  const schluss = Buffer.alloc(22);
  schluss.writeUInt32LE(0x06054b50, 0);
  schluss.writeUInt16LE(zentral.length, 8);
  schluss.writeUInt16LE(zentral.length, 10);
  schluss.writeUInt32LE(verzeichnis.length, 12);
  schluss.writeUInt32LE(stelle, 16);
  return Buffer.concat([...lokal, verzeichnis, schluss]);
}

/** Beigaben direkt aus dem Repo, ohne Build. */
export const BEIGABEN = {
  format: path.join(WURZEL, 'docs', 'vorlagenformat.md'),
  schrift: path.join(BEISPIELE, 'bauchbinde', 'schrift'),
  video: path.join(WURZEL, 'src', 'beigaben', 'video'),
  arten: path.join(WURZEL, 'vorlagen-arten'),
};

/** Netzwerkkabel zu einem Port: `ziehe` friert alles ein, so wie ein Stromausfall, ohne dass sich jemand abmeldet. */
export async function steckeKabel(zu: number) {
  let steckt = true;
  const alle = new Set<net.Socket>();
  const server = net.createServer((a) => {
    const b = net.connect(zu, '127.0.0.1');
    for (const [x, y] of [[a, b], [b, a]] as const) {
      alle.add(x);
      x.on('error', () => {});
      x.on('close', () => (alle.delete(x), y.destroy()));
      // Ein Kabel speichert nichts: Ohne diese Bremse läge ein ganzes Video schon hier und käme auch nach dem Ziehen noch an.
      x.on('data', (d) => steckt && !y.write(d) && x.pause());
      y.on('drain', () => x.resume());
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    port: (server.address() as net.AddressInfo).port,
    ziehe: () => (steckt = false),
    stecke: () => (steckt = true),
    weg: async () => {
      for (const s of alle) s.destroy();
      await new Promise((ok) => server.close(ok));
    },
  };
}
