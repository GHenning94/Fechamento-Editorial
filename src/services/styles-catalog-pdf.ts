/** PDF da exportação de estilos, com o mesmo header do checklist. */

import { CHECKLIST_HEADER_JPEG_B64 } from "../assets/checklist-header-data";
import type { StyleCatalog, StyleCatalogEntry } from "./styles-catalog";

const PAGE_W = 595.276;
const PAGE_H = 841.89;
const HEADER_H = 132;
const SIDE = 28;
const COL_GAP = 8;
const COLS = 3;
const BOTTOM = 36;
const TITLE_DARK = "0.301 0.302 0.31";
const HEAD_GRAY = "0.475 0.482 0.492";
const TEXT_GRAY = "0.447 0.453 0.463";
const RULE = "0.862 0.866 0.871";

function sanitizePdfText(text: string): string {
  return (text || "")
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00A0/g, " ");
}

function pdfString(text: string): string {
  const value = sanitizePdfText(text);
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const mapped = code <= 255 ? code : 63;
    if (mapped === 40 || mapped === 41 || mapped === 92) {
      out += `\\${String.fromCharCode(mapped)}`;
    } else if (mapped < 32 || mapped > 126) {
      out += `\\${mapped.toString(8).padStart(3, "0")}`;
    } else {
      out += String.fromCharCode(mapped);
    }
  }
  return `(${out})`;
}

function asciiBytes(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value.charCodeAt(i) & 0xff;
  }
  return out;
}

function decodeBase64(b64: string): Uint8Array {
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const padded = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const a = table.indexOf(padded[i]);
    const b = table.indexOf(padded[i + 1] || "A");
    const cChar = padded[i + 2];
    const dChar = padded[i + 3];
    const c = !cChar || cChar === "=" ? -1 : table.indexOf(cChar);
    const d = !dChar || dChar === "=" ? -1 : table.indexOf(dChar);
    const n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    out.push((n >> 16) & 255);
    if (c >= 0) out.push((n >> 8) & 255);
    if (d >= 0) out.push(n & 255);
  }
  return Uint8Array.from(out);
}

function jpegSize(bytes: Uint8Array): { w: number; h: number } {
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        h: (bytes[i + 5] << 8) | bytes[i + 6],
        w: (bytes[i + 7] << 8) | bytes[i + 8],
      };
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    i += 2 + len;
  }
  return { w: 555, h: 313 };
}

function helveticaWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (code === 32) units += 278;
    else if ("ijltfI!.,:;|'".includes(ch)) units += 278;
    else if ("()[]-/".includes(ch)) units += 333;
    else if ("mwMW@%".includes(ch)) units += 833;
    else if (code >= 65 && code <= 90) units += 667;
    else units += 556;
  }
  return (units * fontSize) / 1000;
}

function wrapText(text: string, fontSize: number, maxWidth: number): string[] {
  const words = sanitizePdfText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  const fits = (value: string): boolean => helveticaWidth(value, fontSize) <= maxWidth;
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && !fits(next)) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function textAt(x: number, y: number, size: number, font: "F1" | "F2", color: string, value: string): string {
  return `BT /${font} ${size} Tf ${color} rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(value)} Tj ET`;
}

function displayTitle(name: string): string {
  return (name || "").replace(/\.indd$/i, "").trim() || "documento";
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  const kx = 0.5522847498 * rx;
  const ky = 0.5522847498 * ry;
  return [
    `${(cx - rx).toFixed(2)} ${cy.toFixed(2)} m`,
    `${(cx - rx).toFixed(2)} ${(cy + ky).toFixed(2)} ${(cx - kx).toFixed(2)} ${(cy + ry).toFixed(2)} ${cx.toFixed(2)} ${(cy + ry).toFixed(2)} c`,
    `${(cx + kx).toFixed(2)} ${(cy + ry).toFixed(2)} ${(cx + rx).toFixed(2)} ${(cy + ky).toFixed(2)} ${(cx + rx).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx + rx).toFixed(2)} ${(cy - ky).toFixed(2)} ${(cx + kx).toFixed(2)} ${(cy - ry).toFixed(2)} ${cx.toFixed(2)} ${(cy - ry).toFixed(2)} c`,
    `${(cx - kx).toFixed(2)} ${(cy - ry).toFixed(2)} ${(cx - rx).toFixed(2)} ${(cy - ky).toFixed(2)} ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} c`,
  ].join(" ");
}

/** Cobre o ícone de limpar formulário e redesenha os círculos do header por baixo dele. */
function hideClearFormIcon(): string {
  const imgW = 2381;
  const imgH = 528;
  const sx = PAGE_W / imgW;
  const sy = HEADER_H / imgH;
  const circles = [
    { cx: 245.5, cy: 236, r: 87, gray: 240 / 255 },
    { cx: 430.5, cy: 235.5, r: 79, gray: 243 / 255 },
  ];
  const cmds: string[] = [];
  const rectX = 220 * sx;
  const rectBottom = PAGE_H - 336 * sy;
  const rectW = (410 - 220) * sx;
  const rectH = (336 - 142) * sy;
  cmds.push(`1 1 1 rg ${rectX.toFixed(2)} ${rectBottom.toFixed(2)} ${rectW.toFixed(2)} ${rectH.toFixed(2)} re f`);
  for (const circle of circles) {
    const cx = circle.cx * sx;
    const cy = PAGE_H - circle.cy * sy;
    const rx = circle.r * sx;
    const ry = circle.r * sy;
    cmds.push(`1 1 1 rg ${ellipsePath(cx, cy, rx + 1.2, ry + 1.2)} h f`);
    const g = circle.gray.toFixed(3);
    cmds.push(`${g} ${g} ${g} rg ${ellipsePath(cx, cy, rx, ry)} h f`);
  }
  return cmds.join("\n");
}

function columnWidth(): number {
  return (PAGE_W - SIDE * 2 - COL_GAP * (COLS - 1)) / COLS;
}

function entryHeight(entry: StyleCatalogEntry, colW: number): number {
  const nameLines = wrapText(entry.name, 8, colW).length;
  const folderLines = entry.folder ? wrapText(entry.folder, 6.5, colW).length : 0;
  const detailLines = entry.lines.flatMap((line) => wrapText(line, 7, colW - 4)).length;
  return nameLines * 10 + folderLines * 8 + detailLines * 8.5 + 8;
}

export function buildStylesCatalogPdf(catalog: StyleCatalog): Uint8Array {
  const headerBytes = decodeBase64(CHECKLIST_HEADER_JPEG_B64);
  const headerSize = jpegSize(headerBytes);
  const colW = columnWidth();
  const pages: string[][] = [];
  let pageIndex = 0;
  let y = PAGE_H - HEADER_H - 22;

  const startPage = (): string[] => [
    `q ${PAGE_W.toFixed(3)} 0 0 ${HEADER_H.toFixed(2)} 0 ${(PAGE_H - HEADER_H).toFixed(2)} cm /ImHeader Do Q`,
    hideClearFormIcon(),
  ];

  pages.push(startPage());

  const newPage = (): void => {
    pageIndex += 1;
    pages.push(startPage());
    y = PAGE_H - HEADER_H - 20;
  };

  const cmds = (): string[] => pages[pageIndex];

  cmds().push(textAt(SIDE, y, 13, "F2", TITLE_DARK, "EXPORTAÇÃO DE ESTILOS"));
  y -= 16;
  for (const line of wrapText(displayTitle(catalog.documentName), 9, PAGE_W - SIDE * 2)) {
    cmds().push(textAt(SIDE, y, 9, "F1", HEAD_GRAY, line));
    y -= 12;
  }
  y -= 8;

  const drawEntry = (entry: StyleCatalogEntry, x: number, top: number): number => {
    let yy = top;
    for (const line of wrapText(entry.name, 8, colW)) {
      cmds().push(textAt(x, yy, 8, "F2", TITLE_DARK, line));
      yy -= 10;
    }
    if (entry.folder) {
      for (const line of wrapText(entry.folder, 6.5, colW)) {
        cmds().push(textAt(x, yy, 6.5, "F1", HEAD_GRAY, line));
        yy -= 8;
      }
    }
    for (const line of entry.lines.flatMap((item) => wrapText(item, 7, colW - 4))) {
      cmds().push(textAt(x + 4, yy, 7, "F1", TEXT_GRAY, line));
      yy -= 8.5;
    }
    return yy - 8;
  };

  const drawSection = (title: string, entries: StyleCatalogEntry[]): void => {
    const drawHeading = (): void => {
      if (y - 22 < BOTTOM) newPage();
      cmds().push(textAt(SIDE, y, 10, "F2", TITLE_DARK, title));
      y -= 5;
      cmds().push(`${RULE} rg ${SIDE.toFixed(2)} ${y.toFixed(2)} ${(PAGE_W - SIDE * 2).toFixed(2)} 0.6 re f`);
      y -= 12;
    };

    drawHeading();

    if (entries.length === 0) {
      cmds().push(textAt(SIDE, y, 8, "F1", TEXT_GRAY, "Nenhum estilo neste documento."));
      y -= 16;
      return;
    }

    let pending = entries;
    while (pending.length > 0) {
      let band = y - BOTTOM;
      if (band < 48) {
        newPage();
        drawHeading();
        band = y - BOTTOM;
      }

      const columns: StyleCatalogEntry[][] = [[], [], []];
      const heights = [0, 0, 0];
      let index = 0;
      for (let col = 0; col < COLS && index < pending.length; col++) {
        while (index < pending.length) {
          const height = entryHeight(pending[index], colW);
          if (heights[col] > 0 && heights[col] + height > band) break;
          columns[col].push(pending[index]);
          heights[col] += height;
          index += 1;
          if (height > band) break;
        }
      }

      const top = y;
      let used = 0;
      columns.forEach((column, col) => {
        let yy = top;
        const x = SIDE + col * (colW + COL_GAP);
        for (const entry of column) {
          yy = drawEntry(entry, x, yy);
        }
        used = Math.max(used, top - yy);
      });
      y = top - used - 6;
      pending = pending.slice(index);
      if (pending.length > 0) {
        newPage();
        drawHeading();
      }
    }
  };

  drawSection("ESTILOS DE PARÁGRAFO", catalog.paragraphs);
  y -= 4;
  drawSection("ESTILOS DE CARACTERE", catalog.characters);

  const pageCount = pages.length;
  for (let i = 0; i < pageCount; i++) {
    pages[i].push(textAt(SIDE, 22, 8, "F1", HEAD_GRAY, `Página ${i + 1} de ${pageCount}`));
  }

  return assemblePdf(pages.map((page) => page.join("\n")), headerBytes, headerSize, displayTitle(catalog.documentName));
}

function jpegImageObj(id: number, bytes: Uint8Array, size: { w: number; h: number }): string {
  return `${id} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${size.w} /Height ${size.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`;
}

function assemblePdf(pageContents: string[], headerBytes: Uint8Array, headerSize: { w: number; h: number }, title: string): Uint8Array {
  const n = pageContents.length;
  let nextId = 1;
  const font1 = nextId++;
  const font2 = nextId++;
  const headerImageId = nextId++;
  const contentIds = Array.from({ length: n }, () => nextId++);
  const pageIds = Array.from({ length: n }, () => nextId++);
  const pagesId = nextId++;
  const infoId = nextId++;
  const catalogId = nextId++;

  const chunks: Uint8Array[] = [];
  const offsets = new Array<number>(catalogId + 1).fill(0);
  let pos = 0;

  const write = (chunk: string | Uint8Array): void => {
    const bytes = typeof chunk === "string" ? asciiBytes(chunk) : chunk;
    chunks.push(bytes);
    pos += bytes.length;
  };

  const obj = (id: number, body: string): void => {
    offsets[id] = pos;
    write(`${id} 0 obj\n${body}\nendobj\n`);
  };

  write("%PDF-1.4\n%\x80\x81\x82\x83\n");
  obj(font1, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  obj(font2, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  offsets[headerImageId] = pos;
  write(jpegImageObj(headerImageId, headerBytes, headerSize));
  write(headerBytes);
  write("\nendstream\nendobj\n");

  for (let i = 0; i < n; i++) {
    const stream = pageContents[i];
    obj(contentIds[i], `<< /Length ${asciiBytes(stream).length} >>\nstream\n${stream}\nendstream`);
  }

  for (let i = 0; i < n; i++) {
    obj(
      pageIds[i],
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${contentIds[i]} 0 R /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> /XObject << /ImHeader ${headerImageId} 0 R >> >> >>`
    );
  }

  obj(pagesId, `<< /Type /Pages /Count ${n} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`);
  obj(infoId, `<< /Title ${pdfString(`Exportação de estilos — ${title}`)} /Producer (EDITORIAL AUTOCLOSE) >>`);
  obj(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  const xrefPos = pos;
  let xref = `xref\n0 ${catalogId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= catalogId; id++) {
    xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  write(xref);
  write(`trailer\n<< /Size ${catalogId + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}
