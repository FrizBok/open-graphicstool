// Nachgebautes GitHub für die Tests der Updates: Liste der Versionen und Dateien, die es wie das echte auf einem anderen Rechner ablegt.
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { UPDATE_REPO } from '../../src/kern/updates.ts';

export interface Github {
  url: string;
  /** So oft wurde eine Datei selbst abgeholt. */
  abgeholt: () => number;
  /** Antwortet auf jede Anfrage mit diesem Fehler, 0 = wieder normal. */
  stoere: (status: number) => void;
  setze: (name: string, inhalt: Buffer, wie?: { entwurf?: boolean; pruefsumme?: string }) => void;
  /** Hält Dateien nach der ersten Hälfte an, bis der Test sie freigibt. */
  bremse: (an: boolean) => void;
  stoppen: () => Promise<void>;
}

export async function starteGithub(): Promise<Github> {
  const dateien: { name: string; inhalt: Buffer; entwurf: boolean; pruefsumme: string }[] = [];
  let abgeholt = 0;
  let stoerung = 0;
  let gebremst = false;
  const ablage = http.createServer((req, res) => {
    abgeholt++;
    const { inhalt } = dateien[Number(req.url!.slice(1))]!;
    res.writeHead(200, { 'Content-Length': inhalt.length });
    if (!gebremst) return res.end(inhalt);
    res.write(inhalt.subarray(0, inhalt.length / 2));
  });
  const server = http.createServer((req, res) => {
    const json = (status: number, x: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
    if (stoerung) return json(stoerung, { message: 'gestört' });
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === `/repos/${UPDATE_REPO}/releases`) {
      return json(
        200,
        dateien.map((d, id) => ({
          tag_name: `v${/\d+\.\d+\.\d+/.exec(d.name)![0]}`,
          draft: d.entwurf,
          prerelease: false,
          published_at: '2027-01-10T12:00:00Z',
          body: '- Neue Grafiken laden schneller\n- Kleine Fehler behoben',
          assets: [{ id, name: d.name, size: d.inhalt.length, state: 'uploaded', digest: `sha256:${d.pruefsumme}` }],
        })),
      );
    }
    const id = /\/releases\/assets\/(\d+)$/.exec(url.pathname)?.[1];
    if (id && dateien[Number(id)] && req.headers.accept === 'application/octet-stream') {
      return res.writeHead(302, { Location: `http://localhost:${(ablage.address() as AddressInfo).port}/${id}` }).end();
    }
    json(404, { message: 'Not Found' });
  });
  for (const s of [server, ablage]) await new Promise<void>((ok) => s.listen(0, ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    abgeholt: () => abgeholt,
    stoere: (status) => void (stoerung = status),
    setze: (name, inhalt, { entwurf = false, pruefsumme = createHash('sha256').update(inhalt).digest('hex') } = {}) => void dateien.push({ name, inhalt, entwurf, pruefsumme }),
    bremse: (an) => (gebremst = an),
    async stoppen() {
      for (const s of [server, ablage]) {
        s.closeAllConnections();
        await new Promise((ok) => s.close(ok));
      }
    },
  };
}
