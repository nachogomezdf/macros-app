// Solo para pruebas: arma un .xlsx mínimo (valores, combinadas y color de letra).
import { strToU8, zipSync } from "fflate";

export interface FixtureSheet {
  name: string;
  hidden?: boolean;
  /** "D8" → valor; con color: ["Press banca 55-50kg", "CC0000"]. */
  cells: Record<string, string | number | [string | number, string]>;
  merges?: string[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildXlsx(sheets: FixtureSheet[], useSharedStrings = true): Uint8Array {
  const colors: string[] = [];
  const shared: string[] = [];
  const styleOf = (color?: string) => {
    if (!color) return 0;
    let i = colors.indexOf(color);
    if (i < 0) i = colors.push(color) - 1;
    return i + 1;
  };
  const files: Record<string, Uint8Array> = {};
  sheets.forEach((sh, idx) => {
    const rows = new Map<number, string[]>();
    for (const [ref, raw] of Object.entries(sh.cells)) {
      const [v, color] = Array.isArray(raw) ? raw : [raw, undefined];
      const row = Number(/\d+/.exec(ref)?.[0]);
      const s = styleOf(color);
      let xml: string;
      if (typeof v === "number") xml = `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
      else if (useSharedStrings) {
        let k = shared.indexOf(v);
        if (k < 0) k = shared.push(v) - 1;
        xml = `<c r="${ref}" s="${s}" t="s"><v>${k}</v></c>`;
      } else xml = `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
      rows.set(row, [...(rows.get(row) ?? []), xml]);
    }
    const data = [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, cs]) => `<row r="${r}">${cs.join("")}</row>`)
      .join("");
    const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
    files[`xl/worksheets/sheet${idx + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data}</sheetData>${merges}</worksheet>`,
    );
  });
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" ${s.hidden ? 'state="hidden" ' : ""}r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}</Relationships>`,
  );
  const fonts = [`<font><color theme="1"/></font>`, ...colors.map((c) => `<font><color rgb="FF${c}"/></font>`)];
  files["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="${fonts.length}">${fonts.join("")}</fonts><cellXfs count="${fonts.length}">${fonts
      .map((_, i) => `<xf fontId="${i}" numFmtId="0"/>`)
      .join("")}</cellXfs></styleSheet>`,
  );
  if (useSharedStrings)
    files["xl/sharedStrings.xml"] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`,
    );
  return zipSync(files);
}
