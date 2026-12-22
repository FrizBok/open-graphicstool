// Ausliefern von Dateien aus einem Ordner, geschützt gegen Pfade wie "../".

import { createReadStream, promises as fs } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';

const TYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  // Browser lehnen "video/quicktime" ab, spielen den Inhalt aber wie MP4.
  '.mov': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

export function inhaltstyp(datei: string): string {
  return TYPEN[path.extname(datei).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Wandelt einen Teil einer Adresse in einen Pfad innerhalb von `basis` um.
 * Gibt null zurück, wenn der Pfad aus dem Ordner hinausführen würde oder versteckte Dateien meint.
 */
export function sichererPfad(basis: string, adressteil: string): string | null {
  let dekodiert: string;
  try {
    dekodiert = decodeURIComponent(adressteil);
  } catch {
    return null;
  }
  if (dekodiert.includes('\0')) return null;
  const teile = dekodiert.split(/[\\/]+/).filter(Boolean);
  if (teile.some((t) => t === '..' || t.startsWith('.') || /[:*?"<>|]/.test(t))) return null;
  const voll = path.resolve(basis, ...teile);
  const wurzel = path.resolve(basis);
  if (voll !== wurzel && !voll.startsWith(wurzel + path.sep)) return null;
  return voll;
}

/** Schickt eine Datei. Unterstützt Range-Anfragen, damit Videos springen und schleifen können. */
export async function sendeDatei(datei: string, res: ServerResponse, range?: string): Promise<boolean> {
  let stat;
  try {
    stat = await fs.stat(datei);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const kopf: Record<string, string | number> = {
    'Content-Type': inhaltstyp(datei),
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
  };
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : stat.size - Number(m[2]);
    let ende = m[1] && m[2] ? Number(m[2]) : stat.size - 1;
    start = Math.max(0, start);
    ende = Math.min(stat.size - 1, ende);
    if (start > ende) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return true;
    }
    res.writeHead(206, { ...kopf, 'Content-Range': `bytes ${start}-${ende}/${stat.size}`, 'Content-Length': ende - start + 1 });
    await strom(datei, res, start, ende);
    return true;
  }
  res.writeHead(200, { ...kopf, 'Content-Length': stat.size });
  await strom(datei, res);
  return true;
}

function strom(datei: string, res: ServerResponse, start?: number, ende?: number): Promise<void> {
  return new Promise((fertig) => {
    const s = createReadStream(datei, start === undefined ? {} : { start, end: ende });
    s.on('error', () => {
      res.destroy();
      fertig();
    });
    s.on('end', fertig);
    res.on('close', () => {
      s.destroy();
      fertig();
    });
    s.pipe(res);
  });
}
