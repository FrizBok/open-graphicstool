// Findet den PC, der gerade sendet, wenn der bisherige ausfällt oder abgibt. Siehe src/kern/notfall.ts.

import type { Ausweich, RolleAntwort } from '../kern/typen.ts';

const ZEITLIMIT = 1500;

async function frage(adresse: string, pc: string): Promise<string | null> {
  const abbruch = new AbortController();
  const zeitlimit = setTimeout(() => abbruch.abort(), ZEITLIMIT);
  try {
    const res = await fetch(`http://${adresse}/api/notfall/rolle`, { signal: abbruch.signal, cache: 'no-store' });
    const a = (await res.json()) as RolleAntwort;
    // Unter der Adresse könnte inzwischen ein ganz anderes Grafiktool laufen.
    return a.rolle === 'haupt' && a.partner === pc ? adresse : null;
  } catch {
    return null;
  } finally {
    clearTimeout(zeitlimit);
  }
}

/** Adresse des anderen PCs, wenn er sendet, sonst null. */
export async function sendenderPc(a: Ausweich): Promise<string | null> {
  return (await Promise.all(a.adressen.map((x) => frage(x, a.pc)))).find((x) => x !== null) ?? null;
}
