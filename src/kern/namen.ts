// Ordnernamen für Produktionen und Vorlagen.

const UMLAUTE: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };

// Namen, die Windows für Dateien und Ordner nicht erlaubt.
const WINDOWS_RESERVIERT = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** "Medizintagung März 2027" → "Medizintagung-Maerz-2027". Ergebnis ist auf Windows und macOS gültig. */
export function ordnerName(name: string): string {
  const roh = name
    .trim()
    .replace(/[äöüÄÖÜß]/g, (z) => UMLAUTE[z] ?? z)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  if (!roh || WINDOWS_RESERVIERT.test(roh)) return 'Produktion' + (roh ? '-' + roh : '');
  return roh;
}

/** Wie der Name war, nur ohne Zeichen, die Windows oder macOS in Dateinamen nicht erlauben. Ohne Endung. */
export function dateiName(stamm: string): string {
  const roh = stamm
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .slice(0, 100)
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return !roh || WINDOWS_RESERVIERT.test(roh) ? `Video${roh && '-' + roh}` : roh;
}

/**
 * Darf dieser Ordnername als Kennung in einer Adresse vorkommen?
 * Schützt vor Pfaden wie "../" und vor versteckten Ordnern.
 */
export function gueltigeKennung(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 120 &&
    !id.startsWith('.') &&
    !/[\\/:*?"<>|\u0000-\u001f]/.test(id) &&
    !WINDOWS_RESERVIERT.test(id)
  );
}
