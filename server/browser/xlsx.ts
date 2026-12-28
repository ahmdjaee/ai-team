import { readFileSync, statSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";

/**
 * Generator dan pembaca pratinjau `.xlsx` (OOXML) tanpa dependency eksternal.
 * Memakai `node:zlib` (raw deflate/inflate) + pembaca/penulis ZIP standar agar:
 * - QA bisa membuat berkas uji `.xlsx` valid (termasuk uji batas ukuran `sizeKb`) untuk alur impor Excel;
 * - Unduhan `.xlsx` dari aplikasi langsung menampilkan daftar sheet, jumlah baris, dan 5 baris awal isinya.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipWriteEntry = { name: string; data: Buffer; compress?: boolean };

function buildZip(entries: ZipWriteEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const method = entry.compress === false ? 0 : 8;
    const payload = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    locals.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central dir header signature
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 flag
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...locals, centralDir, eocd]);
}

type ZipEntryMeta = {
  name: string;
  method: number;
  compSize: number;
  uncompSize: number;
  localOffset: number;
};

const MAX_XML_ENTRY_BYTES = 12 * 1024 * 1024;
const MAX_XLSX_FILE_BYTES = 20 * 1024 * 1024;

function normalizeZipPath(name: string): string {
  return name.replace(/\\/g, "/").replace(/^\/+/, "");
}

function openZip(buffer: Buffer): {
  names(): string[];
  readText(name: string): string | undefined;
} {
  // Cari End of Central Directory (0x06054b50) dari belakang (komentar ZIP maks 65.535 byte).
  const minPos = Math.max(0, buffer.length - 22 - 65_535);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) throw new Error("struktur akhir ZIP (EOCD) tidak ditemukan");

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > eocdOffset) throw new Error("central directory ZIP di luar batas berkas");

  const entries = new Map<string, ZipEntryMeta>();
  let pos = cdOffset;
  for (let i = 0; i < entryCount && pos + 46 <= cdOffset + cdSize; i += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error("header central directory ZIP rusak");
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = normalizeZipPath(buffer.subarray(pos + 46, pos + 46 + nameLen).toString("utf8"));
    entries.set(name.toLowerCase(), { name, method, compSize, uncompSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return {
    names: () => [...entries.values()].map((entry) => entry.name),
    readText(target: string): string | undefined {
      const meta = entries.get(normalizeZipPath(target).toLowerCase());
      if (!meta) return undefined;
      if (meta.uncompSize > MAX_XML_ENTRY_BYTES) {
        throw new Error(`bagian ${meta.name} terlalu besar (${meta.uncompSize} byte)`);
      }
      if (meta.localOffset + 30 > buffer.length || buffer.readUInt32LE(meta.localOffset) !== 0x04034b50) {
        throw new Error(`local header ${meta.name} rusak`);
      }
      const localNameLen = buffer.readUInt16LE(meta.localOffset + 26);
      const localExtraLen = buffer.readUInt16LE(meta.localOffset + 28);
      const dataStart = meta.localOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + meta.compSize;
      if (dataEnd > buffer.length) throw new Error(`data ${meta.name} terpotong`);
      const slice = buffer.subarray(dataStart, dataEnd);
      if (meta.method === 0) return slice.toString("utf8");
      if (meta.method === 8) return inflateRawSync(slice, { maxOutputLength: MAX_XML_ENTRY_BYTES }).toString("utf8");
      throw new Error(`metode kompresi ZIP ${meta.method} tidak didukung`);
    },
  };
}

// ---------- XML helpers ----------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function colToLetters(colIndex: number): string {
  let n = colIndex + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function lettersToCol(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function attr(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  const raw = match?.[1] ?? match?.[2];
  return raw !== undefined ? unescapeXml(raw) : undefined;
}

// ---------- generator .xlsx ----------

const DEFAULT_XLSX_ROWS: Array<Array<string | number>> = [
  ["id", "nama", "email", "nilai"],
  [1, "Ani Wijaya", "ani@example.com", 95],
  [2, "Budi Santoso", "budi@example.com", 88],
  [3, "Citra Lestari", "citra@example.com", 92],
];

/** Ubah teks CSV/TSV sederhana menjadi matriks baris untuk generator `.xlsx`. */
export function parseDelimitedRows(text: string): Array<Array<string | number>> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) return DEFAULT_XLSX_ROWS;
  const first = lines[0]!;
  const delimiter = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  return lines.map((line) => {
    const cells: string[] = [];
    let current = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') {
          quoted = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === delimiter) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells.map((cell) => {
      if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cell)) {
        const num = Number(cell);
        if (Number.isFinite(num)) return num;
      }
      return cell;
    });
  });
}

function buildWorksheetXml(rows: Array<Array<string | number>>): string {
  const body = rows
    .map((row, rowIdx) => {
      const r = rowIdx + 1;
      const cells = row
        .map((cell, colIdx) => {
          const ref = `${colToLetters(colIdx)}${r}`;
          if (typeof cell === "number" && Number.isFinite(cell)) {
            return `<c r="${ref}"><v>${cell}</v></c>`;
          }
          const str = String(cell ?? "");
          const preserve = /^\s|\s$/.test(str) ? ' xml:space="preserve"' : "";
          return `<c r="${ref}" t="inlineStr"><is><t${preserve}>${escapeXml(str)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r}">${cells}</row>`;
    })
    .join("");
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${body}</sheetData>` +
    "</worksheet>"
  );
}

/**
 * Buat berkas `.xlsx` OOXML valid tanpa dependency tambahan.
 * Jika `padBytes > 0`, menambahkan entri tak-terkompresi `docProps/padding.txt` (terdaftar di
 * `[Content_Types].xml`) agar ukuran file mencapai target uji batas unggah sambil menjaga
 * `sheet1.xml` tetap ringan dan 100% valid di Excel/LibreOffice/PhpSpreadsheet/openpyxl.
 */
export function makeXlsx(options: {
  rows?: Array<Array<string | number>>;
  text?: string;
  sheetName?: string;
  padBytes?: number;
} = {}): Buffer {
  const rows = options.rows ?? (options.text ? parseDelimitedRows(options.text) : DEFAULT_XLSX_ROWS);
  const sheetName = (options.sheetName ?? "Sheet1").replace(/[\[\]:*?/\\]/g, "").slice(0, 31) || "Sheet1";
  const padBytes = Math.max(0, Math.floor(options.padBytes ?? 0));

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (padBytes > 0 ? '<Default Extension="txt" ContentType="text/plain"/>' : "") +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    "</workbook>";

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    "</Relationships>";

  const sheetXml = buildWorksheetXml(rows);

  const entries: ZipWriteEntry[] = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbook, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels, "utf8") },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheetXml, "utf8") },
  ];
  if (padBytes > 0) {
    entries.push({ name: "docProps/padding.txt", data: Buffer.alloc(padBytes, 0x20), compress: false });
  }
  return buildZip(entries);
}

// ---------- previewer .xlsx ----------

export type XlsxPreview = {
  sheets: string[];
  activeSheet: string;
  rowCount: number;
  previewRows: string[][];
};

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1]!;
    let joined = "";
    let tMatch: RegExpExecArray | null;
    tRe.lastIndex = 0;
    while ((tMatch = tRe.exec(inner)) !== null) joined += unescapeXml(tMatch[1]!);
    strings.push(joined);
  }
  return strings;
}

function resolveSheetPath(workbookXml: string, relsXml: string | undefined, zipNames: string[]): {
  sheets: string[];
  firstPath?: string;
} {
  const sheets: Array<{ name: string; relId?: string }> = [];
  const sheetRe = /<sheet\b([^>]*?)\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = sheetRe.exec(workbookXml)) !== null) {
    const attrs = match[1]!;
    const name = attr(attrs, "name");
    if (!name) continue;
    const relId = attr(attrs, "r:id") ?? attr(attrs, "id");
    sheets.push({ name, relId });
  }

  const relMap = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*?)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRe.exec(relsXml)) !== null) {
      const attrs = relMatch[1]!;
      const id = attr(attrs, "Id");
      const target = attr(attrs, "Target");
      if (id && target) relMap.set(id, target);
    }
  }

  let firstPath: string | undefined;
  const firstRel = sheets[0]?.relId ? relMap.get(sheets[0].relId) : undefined;
  if (firstRel) {
    const cleaned = normalizeZipPath(firstRel);
    firstPath = cleaned.startsWith("xl/") ? cleaned : `xl/${cleaned.replace(/^\.\.\//, "")}`;
  } else {
    firstPath =
      zipNames.find((name) => name.toLowerCase() === "xl/worksheets/sheet1.xml") ??
      zipNames.find((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name));
  }
  return { sheets: sheets.map((s) => s.name), firstPath };
}

function parseSheetRows(sheetXml: string, sharedStrings: string[], maxPreviewRows: number, maxCols: number): {
  rowCount: number;
  previewRows: string[][];
} {
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let rowCount = 0;
  const previewRows: string[][] = [];

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(sheetXml)) !== null) {
    const rowBody = rowMatch[1]!;
    if (!rowBody.includes("<c")) continue;
    rowCount += 1;
    if (previewRows.length >= maxPreviewRows) continue;

    const cells: string[] = [];
    let autoCol = 0;
    let cellMatch: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = cellMatch[1]!;
      const inner = cellMatch[2] ?? "";
      const ref = attr(attrs, "r");
      const letters = ref ? /^([A-Z]+)\d+$/i.exec(ref)?.[1]?.toUpperCase() : undefined;
      const col = letters ? lettersToCol(letters) : autoCol;
      autoCol = col + 1;
      if (col < 0 || col >= maxCols) continue;

      const type = attr(attrs, "t");
      let value = "";
      if (type === "inlineStr") {
        tRe.lastIndex = 0;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(inner)) !== null) value += unescapeXml(tMatch[1]!);
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vMatch ? unescapeXml(vMatch[1]!) : "";
        if (type === "s") {
          const idx = Number.parseInt(raw, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : raw;
        } else if (type === "b") {
          value = raw === "1" ? "TRUE" : "FALSE";
        } else {
          value = raw;
        }
      }
      while (cells.length < col) cells.push("");
      cells[col] = value.replace(/\s+/g, " ").trim();
    }
    if (cells.some((c) => c !== "")) previewRows.push(cells);
    else rowCount -= 1;
  }

  return { rowCount, previewRows };
}

/** Baca daftar sheet, jumlah baris, dan cuplikan 5 baris awal dari buffer `.xlsx`. */
export function previewXlsx(buffer: Buffer, options: { maxRows?: number; maxCols?: number } = {}): XlsxPreview {
  const zip = openZip(buffer);
  const workbookXml = zip.readText("xl/workbook.xml");
  if (!workbookXml) throw new Error("xl/workbook.xml tidak ditemukan (bukan berkas .xlsx valid)");
  const relsXml = zip.readText("xl/_rels/workbook.xml.rels");
  const { sheets, firstPath } = resolveSheetPath(workbookXml, relsXml, zip.names());
  if (!firstPath) throw new Error("worksheet tidak ditemukan di workbook");
  const sheetXml = zip.readText(firstPath);
  if (!sheetXml) throw new Error(`worksheet ${firstPath} tidak bisa dibaca`);
  const sharedStrings = parseSharedStrings(zip.readText("xl/sharedStrings.xml"));
  const { rowCount, previewRows } = parseSheetRows(sheetXml, sharedStrings, options.maxRows ?? 5, options.maxCols ?? 20);
  return {
    sheets: sheets.length > 0 ? sheets : ["Sheet1"],
    activeSheet: sheets[0] ?? "Sheet1",
    rowCount,
    previewRows,
  };
}

/** Baca pratinjau `.xlsx` dari berkas di disk (dengan batas ukuran aman agar tidak kehabisan memori). */
export function previewXlsxFile(path: string, options: { maxRows?: number; maxCols?: number } = {}): XlsxPreview | { error: string } {
  try {
    const size = statSync(path).size;
    if (size === 0) return { error: "berkas kosong (0 byte)" };
    if (size > MAX_XLSX_FILE_BYTES) {
      return { error: `berkas terlalu besar untuk pratinjau otomatis (> ${MAX_XLSX_FILE_BYTES / (1024 * 1024)} MB)` };
    }
    return previewXlsx(readFileSync(path), options);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
