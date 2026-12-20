/** Splits one CSV line, honouring double-quoted fields. */
export function parse(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * Parses a whole CSV file (RFC 4180): quoted fields may hold commas, doubled quotes and line
 * breaks; lines end in LF or CRLF; a leading UTF-8 BOM and a trailing newline are ignored.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endRow = () => {
    row.push(cur);
    rows.push(row);
    row = [];
    cur = "";
  };
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n") endRow();
    else if (ch === "\r" && text[i + 1] === "\n") {
      endRow();
      i++;
    } else cur += ch;
  }
  if (quoted) throw new Error("CSV ends inside a quoted field: the file is cut short or malformed");
  if (cur !== "" || row.length) endRow();
  return rows;
}

/**
 * CSV rows as records keyed by the header row. A row with a different number of cells than the
 * header is an error naming its record number; blank lines are skipped.
 */
export function csvRecords(text: string): Array<Record<string, string>> {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const out: Array<Record<string, string>> = [];
  rows.forEach((cells, n) => {
    if (cells.length === 1 && cells[0] === "") return;
    if (cells.length !== header.length)
      throw new Error(
        `CSV record ${n + 2} has ${cells.length} cells but the header has ${header.length}: check the file's quoting`,
      );
    out.push(Object.fromEntries(header.map((h, i) => [h, cells[i] as string])));
  });
  return out;
}
