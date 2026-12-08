// Pure CSV helpers for booking imports. No server imports: unit-testable in isolation.

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

export class BookingImportError extends Error {}

export type DecodedCsv = { text: string; encoding: "utf-8" | "windows-1252" };

/** Excel exports are often Windows-1252; strict UTF-8 first avoids mojibake on valid UTF-8 files. */
export function decodeCsvBytes(bytes: Uint8Array): DecodedCsv {
  if (bytes.length === 0) throw new BookingImportError("Die Datei ist leer.");
  if (bytes.length > MAX_IMPORT_BYTES) throw new BookingImportError("Die Datei ist größer als 5 MB.");
  // XLSX files are ZIP archives ("PK\x03\x04").
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    throw new BookingImportError("Excel-Dateien werden nicht unterstützt. Bitte den Export als CSV herunterladen oder in Excel „Speichern unter → CSV (Trennzeichen-getrennt)“ wählen.");
  }
  if (bytes.includes(0)) throw new BookingImportError("Die Datei ist keine Textdatei. Bitte eine CSV-Datei hochladen.");
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}

/** RFC 4180 parser: quoted fields, doubled quotes, CRLF/LF/CR and a leading BOM. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index++; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += char;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter(cells => cells.some(cell => cell.trim() !== ""));
}

const delimiters = [";", ",", "\t"] as const;

/** The delimiter that splits the header into the most columns wins (ties: first listed). */
export function detectDelimiter(text: string): string {
  const firstLine = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r\n|\n|\r/, 1)[0] ?? "";
  let best: string = delimiters[0];
  let bestWidth = 0;
  for (const delimiter of delimiters) {
    const width = parseCsv(firstLine, delimiter)[0]?.length ?? 0;
    if (width > bestWidth) { best = delimiter; bestWidth = width; }
  }
  return best;
}

/**
 * Some exporters (seen in Eventbrite) wrap a whole record in quotes when one
 * field contains quotes. Such a record parses as a single cell; re-parse it.
 */
export function unwrapQuotedRows(rows: string[][], delimiter: string): string[][] {
  const width = rows[0]?.length ?? 0;
  return rows.map((row, index) => {
    if (index === 0 || width <= 1 || row.length !== 1 || !row[0].includes(delimiter)) return row;
    const inner = parseCsv(row[0], delimiter);
    return inner.length === 1 && inner[0].length === width ? inner[0] : row;
  });
}

/**
 * Comparison key that survives broken umlauts: some exports contain U+FFFD
 * instead of "ä". Dropping every non-ASCII character makes "Käufer" and
 * "K�ufer" (and "Düsseldorf"/"D�sseldorf") compare equal.
 */
export function looseKey(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type CsvRow = { line: number; values: Record<string, string>; raw: Record<string, string> };
export type CsvTable = { headers: string[]; rows: CsvRow[] };

/** Unique display names for the original headers (empty or repeated headers get a suffix). */
export function rawHeaderNames(headers: string[]) {
  const seen = new Map<string, number>();
  return headers.map((header, index) => {
    const base = header || `Spalte ${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

/**
 * `values` is keyed by looseKey(header) for the profiles, `raw` by the original
 * header for storage. `line` is the 1-based record number in the file.
 */
export function readCsvTable(text: string): CsvTable {
  const delimiter = detectDelimiter(text);
  const rows = unwrapQuotedRows(parseCsv(text, delimiter), delimiter);
  if (rows.length < 2) throw new BookingImportError("Die Datei enthält keine Buchungszeilen.");
  if (rows.length - 1 > MAX_IMPORT_ROWS) throw new BookingImportError(`Die Datei enthält mehr als ${MAX_IMPORT_ROWS.toLocaleString("de-DE")} Zeilen.`);
  const headers = rows[0].map(header => header.trim());
  const keys = headers.map(looseKey);
  const names = rawHeaderNames(headers);
  return {
    headers,
    rows: rows.slice(1).map((cells, index) => ({
      line: index + 2,
      values: Object.fromEntries(keys.map((key, column) => [key, (cells[column] ?? "").trim()]).filter(([key]) => key)),
      raw: Object.fromEntries(names.map((name, column) => [name, (cells[column] ?? "").trim()])),
    })),
  };
}
