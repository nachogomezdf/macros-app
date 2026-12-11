/**
 * Lector mínimo de .xlsx (sin dependencias de Node): valores, celdas combinadas y color de letra.
 * Corre igual en el navegador y en el Worker. Solo lee: nunca escribe el archivo.
 */
import { unzipSync, strFromU8 } from "fflate";

export interface XlsxCell {
  /** Texto o número tal como está guardado; null si está vacía. */
  v: string | number | null;
  /** Color de la letra en RRGGBB (mayúsculas), si tiene. */
  color?: string;
}

export interface XlsxSheetInfo {
  name: string;
  visible: boolean;
  path: string;
}

export interface XlsxSheet {
  name: string;
  /** Celda por coordenada "A1", con las combinadas ya propagadas a todo su rango. */
  cell(ref: string): XlsxCell | undefined;
  /** Igual que cell() pero por fila (1-based) y columna (1-based). */
  at(row: number, col: number): XlsxCell | undefined;
  maxRow: number;
  maxCol: number;
  /** Rangos combinados, como "B2:S2". */
  merges: string[];
}

export interface XlsxBook {
  sheets: XlsxSheetInfo[];
  sheet(name: string): XlsxSheet;
}

const decodeEntities = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeEntities(m[1]) : undefined;
};

/** Junta todo el texto de los <t> de un fragmento (cubre texto con formato, <r><t>…). */
const textOf = (xml: string) => {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return decodeEntities(out);
};

export function colToNum(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numToCol(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function parseRef(ref: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref);
  if (!m) throw new Error(`Referencia inválida: ${ref}`);
  return { col: colToNum(m[1]), row: Number(m[2]) };
}

/** Orden de colores del tema según el índice que usa Excel (0 y 1, 2 y 3 van cruzados). */
const THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

export function readXlsx(bytes: Uint8Array): XlsxBook {
  // Primero solo las partes chicas; cada hoja se descomprime recién cuando se pide.
  const files = unzipSync(bytes, { filter: (f) => !f.name.startsWith("xl/worksheets/") });
  const read = (p: string) => {
    if (!files[p] && p.startsWith("xl/worksheets/")) Object.assign(files, unzipSync(bytes, { filter: (f) => f.name === p }));
    return files[p] ? strFromU8(files[p]) : "";
  };

  const shared: string[] = [];
  for (const m of read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  // Tema → colores.
  const theme: Record<string, string> = {};
  for (const m of read("xl/theme/theme1.xml").matchAll(/<a:(dk1|lt1|dk2|lt2|accent\d|hlink|folHlink)>([\s\S]*?)<\/a:\1>/g)) {
    const c = /(?:srgbClr val|lastClr)="([0-9A-Fa-f]{6})"/.exec(m[2]);
    if (c) theme[m[1]] = c[1].toUpperCase();
  }

  // Estilos: cellXfs[s] → fontId → color.
  const styles = read("xl/styles.xml");
  const fontColors: (string | undefined)[] = [];
  const fontsXml = /<fonts[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] ?? "";
  for (const m of fontsXml.matchAll(/<font\s*\/>|<font>([\s\S]*?)<\/font>/g)) {
    const colorTag = /<color\s[^>]*\/?>/.exec(m[1] ?? "")?.[0];
    let color: string | undefined;
    if (colorTag) {
      const rgb = attr(colorTag, "rgb");
      const th = attr(colorTag, "theme");
      if (rgb) color = rgb.slice(-6).toUpperCase();
      else if (th !== undefined) color = theme[THEME_ORDER[Number(th)] ?? ""];
    }
    fontColors.push(color);
  }
  const xfFont: number[] = [];
  const xfsXml = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  for (const m of xfsXml.matchAll(/<xf\s[^>]*?\/?>/g)) xfFont.push(Number(attr(m[0], "fontId") ?? 0));

  // Hojas y sus archivos.
  const rels: Record<string, string> = {};
  for (const m of read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) rels[id] = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  }
  const sheets: XlsxSheetInfo[] = [];
  for (const m of read("xl/workbook.xml").matchAll(/<sheet\s[^>]*>/g)) {
    const name = attr(m[0], "name") ?? "";
    const rid = attr(m[0], "r:id") ?? "";
    const state = attr(m[0], "state") ?? "visible";
    sheets.push({ name, visible: state === "visible", path: rels[rid] ?? "" });
  }

  const cache = new Map<string, XlsxSheet>();

  const sheet = (name: string): XlsxSheet => {
    const hit = cache.get(name);
    if (hit) return hit;
    const info = sheets.find((s) => s.name === name);
    if (!info) throw new Error(`No existe la pestaña "${name}"`);
    const xml = read(info.path);
    const grid = new Map<string, XlsxCell>();
    let maxRow = 0;
    let maxCol = 0;
    for (const m of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = ` ${m[1]}`;
      const ref = attr(tag, "r");
      if (!ref) continue;
      const t = attr(tag, "t");
      const s = Number(attr(tag, "s") ?? 0);
      const inner = m[2] ?? "";
      let v: string | number | null = null;
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      if (t === "s" && raw !== undefined) v = shared[Number(raw)] ?? null;
      else if (t === "inlineStr") v = textOf(inner);
      else if (t === "str" || t === "e") v = raw !== undefined ? decodeEntities(raw) : null;
      else if (t === "b") v = raw === "1" ? "TRUE" : "FALSE";
      else if (raw !== undefined) v = Number(raw);
      if (typeof v === "string" && v.trim() === "") v = null;
      const color = fontColors[xfFont[s] ?? 0];
      if (v === null && !color) continue;
      const { row, col } = parseRef(ref);
      if (v !== null) {
        maxRow = Math.max(maxRow, row);
        maxCol = Math.max(maxCol, col);
      }
      grid.set(`${row},${col}`, color ? { v, color } : { v });
    }
    const merges: string[] = [];
    for (const m of xml.matchAll(/<mergeCell\s[^>]*ref="([^"]+)"/g)) merges.push(m[1]);
    for (const range of merges) {
      const [a, b] = range.split(":");
      if (!b) continue;
      const p = parseRef(a);
      const q = parseRef(b);
      const top = grid.get(`${p.row},${p.col}`);
      if (!top || top.v === null) continue;
      for (let r = p.row; r <= q.row; r++)
        for (let c = p.col; c <= q.col; c++) if (r !== p.row || c !== p.col) grid.set(`${r},${c}`, { ...top });
      maxRow = Math.max(maxRow, q.row);
      maxCol = Math.max(maxCol, q.col);
    }
    const at = (row: number, col: number) => grid.get(`${row},${col}`);
    const out: XlsxSheet = {
      name,
      at,
      cell: (ref) => {
        const { row, col } = parseRef(ref);
        return at(row, col);
      },
      maxRow,
      maxCol,
      merges,
    };
    cache.set(name, out);
    return out;
  };

  return { sheets, sheet };
}
