/** Paginação por extenso, com estilo próprio na fonte de 02_texto_geral. */

import type { CharacterStyle, Document, Layer, Page, PageItem, ParagraphStyle, Text } from "indesign";
import { throwIfAborted } from "../core/checklist-runner";
import { forEachCollectionItem, getCollectionItem, getCollectionLength } from "../utils/collection-helpers";
import { getActiveDocument, getInDesignApp, getInDesignModule } from "../utils/indesign-runtime";
import { averageLuminance, relativeLuminance } from "../utils/png-luminance";
import { readFontInfo } from "../utils/style-property-compare";
import { findNoneCharacterStyle } from "../utils/text-style-context";
import { yieldToHost } from "../utils/yield-to-host";

const STYLE_NAME = "EAC_Paginacao";
const TEXTO_GERAL = "02_texto_geral";
const EXTENSO_LABEL = "EAC_Paginacao_Extenso";
const EXTENSO_WIDTH = 110;
const EXTENSO_GAP = 2.4;
const AUTO_PAGE_NUMBER = 24;
const DARK_LUMINANCE = 0.42;

export interface PaginationResult {
  styleName: string;
  fontLabel: string;
  frames: number;
}

type TextFrame = PageItem & {
  contents?: string;
  paragraphs?: unknown;
  texts?: unknown;
  textFramePreferences?: {
    verticalJustification?: number;
    firstBaselineOffset?: number;
    minimumFirstBaselineOffset?: number;
  };
  parentStory?: { contents?: string };
  overflows?: boolean;
  override?: (destination: Page) => unknown;
  pageItems?: unknown;
};

function numeroParaExtenso(num: number): string {
  const unidades = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
  const dezenas = ["", "dez", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
  const centenas = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

  if (!Number.isFinite(num) || num < 0 || num > 999) return "";
  let value = Math.floor(num);
  if (value === 0) return "Zero";
  if (value === 100) return "Cem";

  let extenso = "";
  if (value >= 100) {
    extenso += centenas[Math.floor(value / 100)];
    value %= 100;
    if (value > 0) extenso += " e ";
  }
  if (value >= 20) {
    extenso += dezenas[Math.floor(value / 10)];
    value %= 10;
    if (value > 0) extenso += " e ";
  } else if (value >= 10) {
    extenso += unidades[value];
    value = 0;
  }
  if (value > 0) extenso += unidades[value];
  const word = extenso.toLowerCase();
  return word ? word.charAt(0).toLocaleUpperCase("pt-BR") + word.slice(1) : "";
}

function pageNumber(name: string): number | null {
  const trimmed = (name || "").trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = parseInt(trimmed, 10);
  return Number.isFinite(value) ? value : null;
}

function isTextFrame(item: PageItem): item is TextFrame {
  try {
    if (/textframe/i.test(item.constructor?.name || "")) return true;
  } catch {
    // tenta pelo conteúdo
  }
  try {
    if ((item as TextFrame).textFramePreferences) return true;
  } catch {
    // ignore
  }
  try {
    return typeof (item as TextFrame).contents === "string" && Boolean((item as { parentStory?: unknown }).parentStory);
  } catch {
    return false;
  }
}

function readCollection(host: object | null | undefined, key: string): unknown {
  if (!host) return undefined;
  try {
    return (host as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function unlockItem(item: PageItem): void {
  try {
    const layer = item.itemLayer;
    if (layer?.isValid) {
      layer.locked = false;
      layer.visible = true;
    }
  } catch {
    // ignore
  }
  try {
    (item as PageItem & { locked?: boolean }).locked = false;
  } catch {
    // ignore
  }
}

function isUsableMaster(master: { isValid?: boolean } | null | undefined): boolean {
  if (!master) return false;
  try {
    if (master.isValid === false) return false;
  } catch {
    return false;
  }
  try {
    if (/nothing/i.test(String(master))) return false;
  } catch {
    // ignore
  }
  return true;
}

function matchingMasterPage(page: Page): Page | null {
  let master: { pages?: unknown; isValid?: boolean } | null = null;
  try {
    master = (page as Page & { appliedMaster?: { pages?: unknown; isValid?: boolean } }).appliedMaster || null;
  } catch {
    return null;
  }
  if (!master || !isUsableMaster(master)) return null;
  const masterSpread = master;
  const length = getCollectionLength(masterSpread.pages);
  if (length <= 0) return null;
  if (length === 1) return getCollectionItem<Page>(masterSpread.pages, 0);

  let matched: Page | null = null;
  try {
    const side = (page as Page & { side?: unknown }).side;
    forEachCollectionItem<Page>(masterSpread.pages, (masterPage) => {
      if (matched || !masterPage?.isValid) return;
      if (side != null && (masterPage as Page & { side?: unknown }).side === side) matched = masterPage;
    });
  } catch {
    // ignore
  }
  return matched || getCollectionItem<Page>(masterSpread.pages, 0);
}

function findParagraphStyle(doc: Document, expected: string): ParagraphStyle | null {
  const target = expected.trim().toLowerCase();
  let found: ParagraphStyle | null = null;

  const visitStyles = (styles: unknown): void => {
    if (found) return;
    forEachCollectionItem<ParagraphStyle>(styles, (style) => {
      if (found || !style?.isValid) return;
      if ((style.name || "").trim().toLowerCase() === target) found = style;
    });
  };

  const visitGroups = (groups: unknown, depth: number): void => {
    if (found || depth > 12) return;
    forEachCollectionItem<{ isValid?: boolean; paragraphStyles?: unknown; paragraphStyleGroups?: unknown }>(
      groups,
      (group) => {
        if (found || group?.isValid === false) return;
        visitStyles(group.paragraphStyles);
        visitGroups(group.paragraphStyleGroups, depth + 1);
      }
    );
  };

  visitStyles(doc.paragraphStyles);
  visitGroups((doc as Document & { paragraphStyleGroups?: unknown }).paragraphStyleGroups, 0);
  return found;
}

function ensurePaginationStyle(doc: Document, textoGeral: ParagraphStyle): ParagraphStyle {
  let style: ParagraphStyle | null = null;
  try {
    const existing = doc.paragraphStyles.itemByName(STYLE_NAME);
    if (existing?.isValid) style = existing;
  } catch {
    style = null;
  }
  if (!style) {
    style = doc.paragraphStyles.add({ name: STYLE_NAME });
  }

  try {
    style.basedOn = textoGeral;
  } catch {
    // a fonte é aplicada abaixo mesmo sem herança
  }

  try {
    style.appliedFont = textoGeral.appliedFont;
  } catch {
    const info = readFontInfo(textoGeral);
    const fontValue = info.fontStyle ? `${info.fontFamily}\t${info.fontStyle}` : info.fontFamily;
    if (fontValue) {
      try {
        (style as ParagraphStyle & { appliedFont: string }).appliedFont = fontValue;
      } catch {
        // ignore
      }
    }
  }

  const fontStyle = readFontInfo(textoGeral).fontStyle;
  if (fontStyle) {
    try {
      (style as ParagraphStyle & { fontStyle?: string }).fontStyle = fontStyle;
    } catch {
      // ignore
    }
  }

  try {
    style.hyphenation = false;
  } catch {
    // ignore
  }

  const { Justification } = getInDesignModule() as { Justification?: { CENTER_ALIGN?: number } };
  if (Justification?.CENTER_ALIGN != null) {
    try {
      style.justification = Justification.CENTER_ALIGN;
    } catch {
      // ignore
    }
  }

  return style;
}

function visitTextFrames(collection: unknown, visit: (frame: TextFrame) => void, depth = 0): void {
  if (depth > 6) return;
  forEachCollectionItem<PageItem>(collection, (item) => {
    if (!item?.isValid) return;
    if (isTextFrame(item)) {
      visit(item);
      return;
    }
    try {
      if (/group/i.test(item.constructor?.name || "")) {
        visitTextFrames(item.pageItems, visit, depth + 1);
      }
    } catch {
      // ignore
    }
  });
}

interface KeptFormat {
  pointSize?: number;
  leading?: number;
  fillColor?: unknown;
  fillTint?: number;
}

function readKeptFormat(frame: TextFrame): KeptFormat {
  const paragraph = getCollectionItem<Text>(frame.paragraphs, 0) || getCollectionItem<Text>(frame.texts, 0);
  const kept: KeptFormat = {};
  if (!paragraph) return kept;
  try {
    if (typeof paragraph.pointSize === "number") kept.pointSize = paragraph.pointSize;
  } catch {
    // ignore
  }
  try {
    const leading = (paragraph as Text & { leading?: number }).leading;
    if (typeof leading === "number") kept.leading = leading;
  } catch {
    // ignore
  }
  try {
    if (paragraph.fillColor) kept.fillColor = paragraph.fillColor;
  } catch {
    // ignore
  }
  try {
    if (typeof paragraph.fillTint === "number") kept.fillTint = paragraph.fillTint;
  } catch {
    // ignore
  }
  return kept;
}

function collectTextFrames(host: object | null | undefined): TextFrame[] {
  const frames: TextFrame[] = [];
  const push = (frame: TextFrame): void => {
    if (!frames.includes(frame)) frames.push(frame);
  };
  visitTextFrames(readCollection(host, "textFrames"), push);
  visitTextFrames(readCollection(host, "allPageItems"), push);
  visitTextFrames(readCollection(host, "pageItems"), push);
  return frames;
}

function readBounds(source: { geometricBounds?: number[] } | null | undefined): number[] | null {
  try {
    const raw = source?.geometricBounds;
    if (!raw || raw.length < 4) return null;
    const bounds = [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])];
    if (bounds.some((value) => !Number.isFinite(value))) return null;
    if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) return null;
    return bounds;
  } catch {
    return null;
  }
}

function readPageBounds(page: Page): number[] | null {
  try {
    const raw = page.bounds;
    if (!raw || raw.length < 4) return null;
    const bounds = [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])];
    if (bounds.some((value) => !Number.isFinite(value))) return null;
    return bounds;
  } catch {
    return null;
  }
}

function samePage(item: PageItem, page: Page): boolean {
  try {
    const parent = item.parentPage;
    if (!parent || typeof parent !== "object") return false;
    if (typeof parent.equals === "function" && parent.equals(page)) return true;
    return parent === page;
  } catch {
    return false;
  }
}

function sameItem(a: PageItem, b: PageItem): boolean {
  if (a === b) return true;
  try {
    if (a.id != null && b.id != null && a.id === b.id) return true;
  } catch {
    // ignore
  }
  return false;
}

function isAutoPageNumber(frame: TextFrame): boolean {
  let raw = "";
  try {
    raw = String(frame.contents ?? "");
  } catch {
    return false;
  }
  const chars = raw.replace(/[\r\n\uFEFF\u0003]/g, "");
  if (chars.length !== 1 || chars.charCodeAt(0) !== AUTO_PAGE_NUMBER) return false;
  const bounds = readBounds(frame);
  if (!bounds) return false;
  const width = bounds[3] - bounds[1];
  const height = bounds[2] - bounds[0];
  return width > 0 && width < 30 && height > 0 && height < 30;
}

function isExtensoFrame(frame: TextFrame): boolean {
  try {
    if ((frame.label || "") === EXTENSO_LABEL) return true;
  } catch {
    // ignore
  }
  try {
    const name = frame.name || "";
    return name === EXTENSO_LABEL || name.startsWith(`${EXTENSO_LABEL}_`);
  } catch {
    return false;
  }
}

function framesOnPage(page: Page): TextFrame[] {
  const frames = collectTextFrames(page);
  const owned = frames.filter((frame) => samePage(frame, page));
  return owned.length > 0 ? owned : frames;
}

function wordOnLeft(page: Page, numberBounds: number[]): boolean {
  const options = (getInDesignModule() as {
    PageSideOptions?: { LEFT_HAND?: number; RIGHT_HAND?: number };
  }).PageSideOptions;
  const side = page.side;
  if (options?.RIGHT_HAND != null && side === options.RIGHT_HAND) return true;
  if (options?.LEFT_HAND != null && side === options.LEFT_HAND) return false;
  const box = readPageBounds(page);
  if (!box) return true;
  return (numberBounds[1] + numberBounds[3]) / 2 >= (box[1] + box[3]) / 2;
}

function textWidth(page: Page, text: string, pointSize: number): number {
  const box = readPageBounds(page);
  const pageWidth = box ? box[3] - box[1] : 210;
  const pointsPerUnit = pageWidth > 500 ? 1 : 72 / 25.4;
  const units = (Math.max(text.length, 1) * pointSize * 0.75) / pointsPerUnit;
  const padding = pointsPerUnit === 1 ? 8 : 3;
  const minimum = pointsPerUnit === 1 ? 40 : 14;
  return Math.min(pageWidth * 0.55, Math.max(minimum, units + padding));
}

function placeBesideNumber(frame: TextFrame, page: Page, numberFrame: TextFrame, numberBounds: number[], text: string, pointSize: number): void {
  const box = readPageBounds(page);
  if (!box) return;
  const onLeft = wordOnLeft(page, numberBounds);
  const edge = innerEdge(page, numberFrame, numberBounds, onLeft);
  const width = Math.min(textWidth(page, text, pointSize), onLeft ? edge - box[1] - EXTENSO_GAP - 3 : box[3] - edge - EXTENSO_GAP - 3);
  const top = numberBounds[0];
  const bottom = numberBounds[2];
  if (onLeft) {
    const right = edge - EXTENSO_GAP;
    const left = Math.max(box[1] + 3, right - width);
    if (right - left >= 8) frame.geometricBounds = [top, left, bottom, right];
    return;
  }
  const left = edge + EXTENSO_GAP;
  const right = Math.min(box[3] - 3, left + width);
  if (right - left >= 8) frame.geometricBounds = [top, left, bottom, right];
}

function widenUntilVisible(frame: TextFrame, page: Page, onLeft: boolean): void {
  const box = readPageBounds(page);
  if (!box) return;
  for (let step = 0; step < 16; step++) {
    let overflows = false;
    try {
      overflows = frame.overflows === true;
    } catch {
      return;
    }
    if (!overflows) return;
    const bounds = readBounds(frame);
    if (!bounds) return;
    if (onLeft) {
      const left = Math.max(box[1] + 3, bounds[1] - 3);
      if (left >= bounds[1] - 0.2) return;
      frame.geometricBounds = [bounds[0], left, bounds[2], bounds[3]];
      continue;
    }
    const right = Math.min(box[3] - 3, bounds[3] + 3);
    if (right <= bounds[3] + 0.2) return;
    frame.geometricBounds = [bounds[0], bounds[1], bounds[2], right];
  }
}

function coversPoint(item: PageItem, x: number, y: number): boolean {
  const bounds = readBounds(item);
  if (!bounds) return false;
  return x >= bounds[1] && x <= bounds[3] && y >= bounds[0] && y <= bounds[2];
}

function graphicCovers(item: PageItem, x: number, y: number): boolean {
  const graphics = (item as PageItem & { allGraphics?: { length: number; item: (index: number) => { geometricBounds?: number[] } } }).allGraphics;
  if (!graphics || graphics.length <= 0) return false;
  for (let index = 0; index < graphics.length; index++) {
    try {
      const graphic = graphics.item(index) as { geometricBounds?: number[] } | undefined;
      const bounds = graphic?.geometricBounds;
      if (!bounds || bounds.length < 4) continue;
      if (x >= Number(bounds[1]) && x <= Number(bounds[3]) && y >= Number(bounds[0]) && y <= Number(bounds[2])) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function isTransparentFill(name: string): boolean {
  return /^(none|nenhum|nenhuma|\[none\]|\[nenhum\]|\[nenhuma\])$/i.test(name.trim());
}

function swatchLuminance(fill: { name?: string; colorValue?: number[]; space?: unknown }, tint?: number): number | null {
  const name = (fill.name || "").trim().toLowerCase();
  if (!name || isTransparentFill(name)) return null;
  if (/paper|papel|white|branco/.test(name)) return 1;
  if (name === "black" || name === "preto") return 0;
  const values = (fill.colorValue || []).map((value) => Number(value)).filter((value) => Number.isFinite(value));
  const strength = typeof tint === "number" && tint >= 0 && tint <= 100 ? tint / 100 : 1;
  const space = String(fill.space || "");
  if (/lab/i.test(space) && values.length >= 1) {
    return (values[0] / 100) * strength + (1 - strength);
  }
  if (values.length >= 4 && !/rgb/i.test(space)) {
    const cyan = (values[0] / 100) * strength;
    const magenta = (values[1] / 100) * strength;
    const yellow = (values[2] / 100) * strength;
    const black = (values[3] / 100) * strength;
    return relativeLuminance(
      255 * (1 - cyan) * (1 - black),
      255 * (1 - magenta) * (1 - black),
      255 * (1 - yellow) * (1 - black)
    );
  }
  if (values.length >= 3) {
    const scale = Math.max(values[0], values[1], values[2]) <= 1 ? 255 : 1;
    const mix = (value: number): number => value * scale * strength + 255 * (1 - strength);
    return relativeLuminance(mix(values[0]), mix(values[1]), mix(values[2]));
  }
  if (values.length === 1) {
    const gray = values[0] <= 100 ? (values[0] / 100) * 255 : values[0];
    const mixed = gray * strength + 255 * (1 - strength);
    return relativeLuminance(mixed, mixed, mixed);
  }
  return null;
}

function itemLuminance(item: PageItem): number | null {
  try {
    const fill = item.fillColor as { name?: string; colorValue?: number[]; space?: unknown };
    const tint = item.fillTint;
    return swatchLuminance(fill, tint);
  } catch {
    return null;
  }
}

function walkFront(collection: unknown, visit: (item: PageItem) => boolean): boolean {
  const length = getCollectionLength(collection);
  for (let index = 0; index < length; index++) {
    const item = getCollectionItem<PageItem>(collection, index);
    if (!item?.isValid) continue;
    let grouped = false;
    try {
      grouped = /group/i.test(item.constructor?.name || "");
    } catch {
      grouped = false;
    }
    if (grouped && walkFront(item.pageItems, visit)) return true;
    if (visit(item)) return true;
  }
  return false;
}

function backgroundLuminance(page: Page, x: number, y: number): { luminance: number | null; image: PageItem | null } {
  let luminance: number | null = null;
  let image: PageItem | null = null;
  const visit = (item: PageItem): boolean => {
    if (isGuideItem(item) || isExtensoFrame(item) || isTextFrame(item) || !coversPoint(item, x, y)) return false;
    try {
      if (item.itemLayer && item.itemLayer.visible === false) return false;
    } catch {
      // ignore
    }
    if (graphicCovers(item, x, y)) {
      image = item;
      return true;
    }
    const value = itemLuminance(item);
    if (value == null) return false;
    luminance = value;
    return true;
  };
  if (!walkFront(page.pageItems, visit)) walkFront(page.masterPageItems, visit);
  return { luminance, image };
}

async function readPng(path: string): Promise<Uint8Array | null> {
  try {
    const uxp = require("uxp") as {
      storage: {
        localFileSystem: { getEntryWithUrl: (url: string) => Promise<{ read: (options?: { format?: string }) => Promise<ArrayBuffer | Uint8Array> }> };
        formats: { binary?: string };
      };
    };
    const entry = await uxp.storage.localFileSystem.getEntryWithUrl(path.startsWith("file:") ? path : `file://${path}`);
    const data = await entry.read(uxp.storage.formats.binary ? { format: uxp.storage.formats.binary } : undefined);
    return data instanceof Uint8Array ? data : new Uint8Array(data);
  } catch {
    return null;
  }
}

async function sampleImageLuminance(item: PageItem, x: number, y: number): Promise<number | null> {
  const duplicate = (item as PageItem & { duplicate?: () => PageItem }).duplicate;
  if (typeof duplicate !== "function") return null;
  let copy: PageItem | null = null;
  try {
    copy = duplicate.call(item);
    if (!copy) return null;
    const size = 8;
    copy.geometricBounds = [y - size / 2, x - size / 2, y + size / 2, x + size / 2];
    const uxp = require("uxp") as {
      storage: {
        localFileSystem: {
          getTemporaryFolder: () => Promise<{ createFile: (name: string, options?: { overwrite?: boolean }) => Promise<{ nativePath: string }> }>;
        };
      };
    };
    const folder = await uxp.storage.localFileSystem.getTemporaryFolder();
    const file = await folder.createFile("eac-paginacao-fundo.png", { overwrite: true });
    const format = (getInDesignModule() as { ExportFormat?: { PNG_FORMAT?: string } }).ExportFormat?.PNG_FORMAT;
    if (!format) return null;
    try {
      const preferences = getInDesignApp().pngExportPreferences;
      preferences.exportResolution = 24;
      preferences.transparentBackground = false;
    } catch {
      // ignore
    }
    (copy as PageItem & { exportFile?: (kind: string, to: string, showingOptions?: boolean) => void }).exportFile?.(format, file.nativePath, false);
    const bytes = await readPng(file.nativePath);
    return bytes ? averageLuminance(bytes) : null;
  } catch {
    return null;
  } finally {
    try {
      copy?.remove?.();
    } catch {
      // ignore
    }
  }
}

async function backgroundIsDark(page: Page, bounds: number[]): Promise<boolean> {
  const x = (bounds[1] + bounds[3]) / 2;
  const y = (bounds[0] + bounds[2]) / 2;
  const found = backgroundLuminance(page, x, y);
  let luminance = found.luminance;
  if (found.image) luminance = await sampleImageLuminance(found.image, x, y);
  if (luminance == null) return false;
  return luminance < DARK_LUMINANCE;
}

function findSwatch(doc: Document, names: string[]): { name: string } | null {
  for (const name of names) {
    try {
      const swatch = doc.swatches?.itemByName(name);
      if (swatch?.isValid) return swatch;
    } catch {
      // ignore
    }
  }
  return null;
}

function inkForContrast(doc: Document, dark: boolean): { name: string } | null {
  return dark
    ? findSwatch(doc, ["Paper", "Papel", "[Paper]", "[Papel]"])
    : findSwatch(doc, ["Black", "Preto", "[Black]", "[Preto]"]);
}

function isGuideItem(item: PageItem): boolean {
  try {
    return /guia/i.test(item.itemLayer?.name || "");
  } catch {
    return false;
  }
}

function isSmallGraphic(item: PageItem): boolean {
  try {
    if (/textframe|group/i.test(item.constructor?.name || "")) return false;
  } catch {
    return false;
  }
  const bounds = readBounds(item);
  if (!bounds) return false;
  const width = bounds[3] - bounds[1];
  const height = bounds[2] - bounds[0];
  return width > 0 && height > 0 && width < 32 && height < 32;
}

function overlaps(a: number[], b: number[], pad: number): boolean {
  return a[1] < b[3] + pad && a[3] > b[1] - pad && a[0] < b[2] + pad && a[2] > b[0] - pad;
}

/** Borda interna do círculo da numeração, já descontando o grafismo colado nela. */
function innerEdge(page: Page, numberFrame: TextFrame, numberBounds: number[], onLeft: boolean): number {
  let edge = onLeft ? numberBounds[1] : numberBounds[3];
  forEachCollectionItem<PageItem>(page.allPageItems, (item) => {
    if (!item?.isValid || sameItem(item, numberFrame) || isGuideItem(item) || !isSmallGraphic(item)) return;
    if (!samePage(item, page)) return;
    const bounds = readBounds(item);
    if (!bounds || !overlaps(bounds, numberBounds, 4)) return;
    edge = onLeft ? Math.min(edge, bounds[1]) : Math.max(edge, bounds[3]);
  });
  return edge;
}

function extensoRect(page: Page, numberFrame: TextFrame, numberBounds: number[]): number[] | null {
  const box = readPageBounds(page);
  if (!box) return null;
  const onLeft = wordOnLeft(page, numberBounds);
  const edge = innerEdge(page, numberFrame, numberBounds, onLeft);
  const top = numberBounds[0];
  const bottom = numberBounds[2];
  const margin = 3;
  if (onLeft) {
    const right = edge - EXTENSO_GAP;
    let left = right - EXTENSO_WIDTH;
    if (left < box[1] + margin) left = box[1] + margin;
    if (right - left < 12) return null;
    return [top, left, bottom, right];
  }
  const left = edge + EXTENSO_GAP;
  let right = left + EXTENSO_WIDTH;
  if (right > box[3] - margin) right = box[3] - margin;
  if (right - left < 12) return null;
  return [top, left, bottom, right];
}

function paginationLayer(doc: Document): Layer | null {
  const names = ["PAGINACAO", "PAGINAÇÃO", "Paginação", "Paginacao"];
  for (const name of names) {
    try {
      const layer = doc.layers?.itemByName(name);
      if (layer?.isValid) return layer;
    } catch {
      // ignore
    }
  }
  const length = getCollectionLength(doc.layers);
  for (let index = 0; index < length; index++) {
    const layer = getCollectionItem<Layer>(doc.layers, index);
    if (!layer?.isValid) continue;
    const key = layer.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "")
      .toLowerCase();
    if (key === "paginacao") return layer;
  }
  return null;
}

function markExtenso(frame: TextFrame): void {
  try {
    frame.label = EXTENSO_LABEL;
  } catch {
    // ignore
  }
  try {
    frame.name = EXTENSO_LABEL;
  } catch {
    // ignore
  }
}

function clearWrapAndPaint(doc: Document, frame: TextFrame): void {
  try {
    const { TextWrapModes } = getInDesignModule() as { TextWrapModes?: { NONE?: number } };
    const prefs = (frame as TextFrame & { textWrapPreferences?: { textWrapMode?: number } }).textWrapPreferences;
    if (prefs && TextWrapModes?.NONE != null) prefs.textWrapMode = TextWrapModes.NONE;
  } catch {
    // ignore
  }
  for (const name of ["None", "Nenhum", "[None]", "[Nenhum]"]) {
    try {
      const swatch = doc.swatches?.itemByName(name);
      if (!swatch?.isValid) continue;
      frame.fillColor = swatch;
      // O InDesign recoloca 1 pt na primeira atribuição; a segunda é a que fica.
      frame.strokeWeight = 0;
      frame.strokeColor = swatch;
      frame.strokeWeight = 0;
      frame.strokeColor = swatch;
      break;
    } catch {
      // ignore
    }
  }
  try {
    if (frame.textFramePreferences) {
      frame.textFramePreferences.insetSpacing = 0;
      const off = (getInDesignModule() as { AutoSizingTypeEnum?: { OFF?: number } }).AutoSizingTypeEnum?.OFF;
      if (off != null) frame.textFramePreferences.autoSizingType = off;
    }
  } catch {
    // ignore
  }
}

function findCompanion(page: Page, numberBounds: number[]): TextFrame | null {
  let best: TextFrame | null = null;
  let bestDistance = 40;
  for (const frame of framesOnPage(page)) {
    if (!isExtensoFrame(frame)) continue;
    const bounds = readBounds(frame);
    if (!bounds) continue;
    const distance = Math.abs((bounds[0] + bounds[2]) / 2 - (numberBounds[0] + numberBounds[2]) / 2);
    if (distance < bestDistance) {
      best = frame;
      bestDistance = distance;
    }
  }
  return best;
}

function ensureExtensoFrame(
  doc: Document,
  masterPage: Page,
  numberFrame: TextFrame,
  numberBounds: number[]
): TextFrame | null {
  const rect = extensoRect(masterPage, numberFrame, numberBounds);
  if (!rect) return null;
  let frame = findCompanion(masterPage, numberBounds);
  if (!frame) {
    try {
      const active = doc.activeLayer;
      if (active?.isValid) {
        active.locked = false;
        active.visible = true;
      }
    } catch {
      // ignore
    }
    const created = masterPage.textFrames?.add();
    if (!created || !isTextFrame(created)) return null;
    frame = created;
  }
  unlockItem(frame);
  try {
    frame.geometricBounds = rect;
  } catch {
    return null;
  }
  let layer: Layer | null = paginationLayer(doc);
  if (!layer) {
    try {
      layer = numberFrame.itemLayer;
    } catch {
      layer = null;
    }
  }
  if (layer) {
    try {
      layer.locked = false;
      layer.visible = true;
      frame.itemLayer = layer;
    } catch {
      // ignore
    }
  }
  markExtenso(frame);
  clearWrapAndPaint(doc, frame);
  try {
    frame.bringToFront?.();
  } catch {
    // ignore
  }
  return frame;
}

function findOverride(page: Page, masterItem: PageItem): TextFrame | null {
  let found: TextFrame | null = null;
  const visit = (collection: unknown): void => {
    forEachCollectionItem<PageItem>(collection, (item) => {
      if (found || !item?.isValid) return;
      try {
        const source = (item as PageItem & { overriddenMasterPageItem?: PageItem }).overriddenMasterPageItem;
        if (source && sameItem(source, masterItem) && isTextFrame(item)) found = item;
      } catch {
        // ignore
      }
      if (!found) visit(item.pageItems);
    });
  };
  visit(page.allPageItems);
  visit(page.pageItems);
  return found;
}

function releaseOnPage(masterFrame: TextFrame, page: Page, numberBounds: number[]): TextFrame | null {
  if (samePage(masterFrame, page)) return masterFrame;
  const labeled = findCompanion(page, numberBounds);
  if (labeled && samePage(labeled, page)) return labeled;
  try {
    const released = masterFrame.override?.(page);
    if (released && typeof released === "object" && isTextFrame(released as PageItem) && samePage(released as PageItem, page)) {
      return released as TextFrame;
    }
  } catch {
    // a página já destacou esta caixa da mestra
  }
  const found = findOverride(page, masterFrame);
  if (found && samePage(found, page)) return found;
  try {
    const copy = (masterFrame as TextFrame & { duplicate?: (target: Page) => unknown }).duplicate?.(page);
    if (copy && typeof copy === "object" && isTextFrame(copy as PageItem) && samePage(copy as PageItem, page)) {
      return copy as TextFrame;
    }
  } catch {
    // a página não aceitou uma caixa nova
  }
  return null;
}

function stylePointSize(style: ParagraphStyle): number {
  try {
    const size = (style as ParagraphStyle & { pointSize?: number }).pointSize;
    if (typeof size === "number" && size > 0 && size < 200) return size;
  } catch {
    // ignore
  }
  return 10;
}

function applyExtensoText(
  frame: TextFrame,
  text: string,
  style: ParagraphStyle,
  noneChar: CharacterStyle | null,
  alignment: number | undefined,
  verticalCenter: number | undefined,
  ink: { name: string } | null
): void {
  const prefs = frame.textFramePreferences;
  if (prefs) {
    const ascent = (getInDesignModule() as { FirstBaseline?: { ASCENT_OFFSET?: number } }).FirstBaseline?.ASCENT_OFFSET;
    if (ascent != null) {
      try {
        prefs.firstBaselineOffset = ascent;
      } catch {
        // ignore
      }
    }
    try {
      prefs.minimumFirstBaselineOffset = 0;
    } catch {
      // ignore
    }
    if (verticalCenter != null) {
      try {
        prefs.verticalJustification = verticalCenter;
      } catch {
        // ignore
      }
    }
  }
  const story = frame.parentStory;
  if (story) {
    try {
      story.contents = text;
    } catch {
      frame.contents = text;
    }
  } else {
    frame.contents = text;
  }
  const paragraphs: Text[] = [];
  forEachCollectionItem<Text>(frame.paragraphs, (paragraph) => {
    if (paragraph) paragraphs.push(paragraph);
  });
  if (paragraphs.length === 0) {
    const seed = getCollectionItem<Text>(frame.texts, 0);
    if (seed) paragraphs.push(seed);
  }
  for (const paragraph of paragraphs) {
    try {
      paragraph.appliedParagraphStyle = style;
    } catch {
      // ignore
    }
    if (noneChar) {
      try {
        paragraph.appliedCharacterStyle = noneChar;
      } catch {
        // ignore
      }
    }
    try {
      paragraph.pointSize = stylePointSize(style);
    } catch {
      // ignore
    }
    try {
      const leading = (style as ParagraphStyle & { leading?: number }).leading;
      if (typeof leading === "number") (paragraph as Text & { leading?: number }).leading = leading;
    } catch {
      // ignore
    }
    if (alignment != null) {
      try {
        paragraph.justification = alignment;
      } catch {
        // ignore
      }
    }
    if (ink) {
      try {
        paragraph.fillColor = ink as Text["fillColor"];
        paragraph.fillTint = 100;
      } catch {
        // ignore
      }
    }
  }
}

function restoreNumberFrame(doc: Document, frame: TextFrame): void {
  const paragraph = getCollectionItem<Text>(frame.paragraphs, 0) || getCollectionItem<Text>(frame.texts, 0);
  if (!paragraph) return;
  let styleName = "";
  try {
    styleName = paragraph.appliedParagraphStyle?.name || "";
  } catch {
    return;
  }
  if (styleName !== STYLE_NAME) return;

  const kept = readKeptFormat(frame);
  let justification: number | undefined;
  try {
    justification = paragraph.justification;
  } catch {
    justification = undefined;
  }
  let fontName = "";
  try {
    fontName = String((paragraph as Text & { appliedFont?: { name?: string } }).appliedFont?.name || "");
  } catch {
    fontName = "";
  }
  const family = fontName.split("\t")[0] || "Gotham Rounded_JMS";
  const bold = `${family}\tBold`;
  const none =
    findParagraphStyle(doc, "[Sem estilo de parágrafo]") ||
    findParagraphStyle(doc, "[No Paragraph Style]");
  const noneChar = findNoneCharacterStyle(doc);
  unlockItem(frame);

  const rewrite = (): void => {
    try {
      (paragraph as Text & { appliedFont?: string }).appliedFont = bold;
    } catch {
      // ignore
    }
    try {
      (paragraph as Text & { fontStyle?: string }).fontStyle = "Bold";
    } catch {
      // ignore
    }
    if (typeof kept.pointSize === "number") {
      try {
        paragraph.pointSize = kept.pointSize;
      } catch {
        // ignore
      }
    }
    if (typeof kept.leading === "number") {
      try {
        (paragraph as Text & { leading?: number }).leading = kept.leading;
      } catch {
        // ignore
      }
    }
    if (kept.fillColor) {
      try {
        const named = kept.fillColor as { name?: string };
        const swatch = named.name ? doc.swatches?.itemByName(named.name) : undefined;
        paragraph.fillColor = (swatch?.isValid ? swatch : named) as Text["fillColor"];
      } catch {
        // ignore
      }
    }
    if (justification != null) {
      try {
        paragraph.justification = justification;
      } catch {
        // ignore
      }
    }
    if (noneChar) {
      try {
        paragraph.appliedCharacterStyle = noneChar;
      } catch {
        // ignore
      }
    }
  };

  rewrite();
  if (none) {
    try {
      paragraph.appliedParagraphStyle = none;
    } catch {
      // ignore
    }
  }
  rewrite();
}

export async function applyPagination(
  onProgress?: (percent: number, label: string) => void,
  signal?: AbortSignal
): Promise<PaginationResult> {
  const doc = getActiveDocument();
  const app = getInDesignApp();
  const moduleRef = getInDesignModule() as {
    UserInteractionLevels?: { NEVER_INTERACT?: number; INTERACT_WITH_ALL?: number };
    Justification?: { LEFT_ALIGN?: number; RIGHT_ALIGN?: number };
    VerticalJustification?: { CENTER_ALIGN?: number };
  };
  const previousInteraction = app.scriptPreferences?.userInteractionLevel;
  const never = moduleRef.UserInteractionLevels?.NEVER_INTERACT;
  const alignLeft = moduleRef.Justification?.LEFT_ALIGN;
  const alignRight = moduleRef.Justification?.RIGHT_ALIGN;
  const verticalCenter = moduleRef.VerticalJustification?.CENTER_ALIGN;
  const alignmentFor = (page: Page, bounds: number[]): number | undefined => (wordOnLeft(page, bounds) ? alignRight : alignLeft);

  try {
    if (never != null && app.scriptPreferences) {
      app.scriptPreferences.userInteractionLevel = never;
    }

    throwIfAborted(signal);
    onProgress?.(8, "Lendo texto geral");
    const textoGeral = findParagraphStyle(doc, TEXTO_GERAL);
    if (!textoGeral) {
      throw new Error(`O estilo ${TEXTO_GERAL} não foi encontrado neste documento.`);
    }

    const font = readFontInfo(textoGeral);
    const fontLabel = [font.fontFamily, font.fontStyle].filter(Boolean).join(" ") || TEXTO_GERAL;
    onProgress?.(16, "Criando estilo de paginação");
    const style = ensurePaginationStyle(doc, textoGeral);
    const noneChar = findNoneCharacterStyle(doc);

    const pages: Page[] = [];
    forEachCollectionItem<Page>(doc.pages, (page) => {
      if (page?.isValid) pages.push(page);
    });
    const masterPages: Page[] = [];
    forEachCollectionItem<{ pages?: unknown; isValid?: boolean }>(doc.masterSpreads, (spread) => {
      if (!spread?.isValid) return;
      forEachCollectionItem<Page>(spread.pages, (masterPage) => {
        if (masterPage?.isValid) masterPages.push(masterPage);
      });
    });

    onProgress?.(22, "Restaurando a numeração");
    for (const masterPage of masterPages) {
      for (const numberFrame of framesOnPage(masterPage)) {
        if (isAutoPageNumber(numberFrame)) restoreNumberFrame(doc, numberFrame);
      }
    }
    for (const page of pages) {
      for (const numberFrame of framesOnPage(page)) {
        if (isAutoPageNumber(numberFrame)) restoreNumberFrame(doc, numberFrame);
      }
    }

    const black = inkForContrast(doc, false);
    let numbers = 0;
    onProgress?.(28, "Posicionando o extenso nas mestras");
    for (const masterPage of masterPages) {
      throwIfAborted(signal);
      for (const numberFrame of framesOnPage(masterPage)) {
        if (!isAutoPageNumber(numberFrame)) continue;
        const bounds = readBounds(numberFrame);
        if (!bounds) continue;
        const extenso = ensureExtensoFrame(doc, masterPage, numberFrame, bounds);
        if (!extenso) continue;
        numbers += 1;
        applyExtensoText(extenso, "\u00A0", style, noneChar, alignmentFor(masterPage, bounds), verticalCenter, black);
        clearWrapAndPaint(doc, extenso);
      }
    }

    if (numbers === 0) {
      throw new Error("Não encontrei a numeração automática nas páginas-mestras.");
    }

    let frames = 0;
    for (let index = 0; index < pages.length; index++) {
      throwIfAborted(signal);
      const page = pages[index];
      const pageName = (page.name || "").trim();
      const number = pageNumber(pageName);
      const word = number == null ? "" : numeroParaExtenso(number);
      onProgress?.(
        30 + Math.round((index / Math.max(pages.length, 1)) * 65),
        `Página ${index + 1} de ${pages.length}`
      );
      if (index % 3 === 0) await yieldToHost(12);
      if (!word) continue;

      const masterPage = matchingMasterPage(page);
      if (!masterPage) continue;
      for (const numberFrame of framesOnPage(masterPage)) {
        if (!isAutoPageNumber(numberFrame)) continue;
        const bounds = readBounds(numberFrame);
        if (!bounds) continue;
        const companion = findCompanion(masterPage, bounds);
        if (!companion) continue;
        const local = releaseOnPage(companion, page, bounds);
        if (!local) continue;
        unlockItem(local);
        markExtenso(local);
        placeBesideNumber(local, page, numberFrame, bounds, word, stylePointSize(style));
        applyExtensoText(local, word, style, noneChar, alignmentFor(page, bounds), verticalCenter, black);
        placeBesideNumber(local, page, numberFrame, bounds, word, stylePointSize(style));
        clearWrapAndPaint(doc, local);
        widenUntilVisible(local, page, wordOnLeft(page, bounds));
        const placed = readBounds(local);
        const dark = placed ? await backgroundIsDark(page, placed) : false;
        const ink = inkForContrast(doc, dark);
        forEachCollectionItem<Text>(local.paragraphs, (paragraph) => {
          if (!paragraph || !ink) return;
          try {
            paragraph.fillColor = ink as Text["fillColor"];
            paragraph.fillTint = 100;
          } catch {
            // ignore
          }
        });
        frames += 1;
      }
    }

    if (frames === 0) {
      throw new Error("A numeração foi encontrada na mestra, mas o texto por extenso não entrou nas páginas.");
    }

    try {
      (doc as Document & { recompose?: () => void }).recompose?.();
    } catch {
      // ignore
    }

    onProgress?.(100, "Paginação aplicada");
    return { styleName: STYLE_NAME, fontLabel, frames };
  } finally {
    try {
      if (app.scriptPreferences && previousInteraction != null) {
        app.scriptPreferences.userInteractionLevel = previousInteraction;
      }
    } catch {
      // ignore
    }
  }
}
