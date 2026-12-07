/** Lista estilos de parágrafo e de caractere do documento ativo, com a configuração legível. */

import type { Document, ParagraphStyle } from "indesign";
import { forEachCollectionItem } from "../utils/collection-helpers";
import { getActiveDocument, getInDesignModule, runInDesignReadOnly } from "../utils/indesign-runtime";
import { isAutoLeadingValue, isOpticalKerning, readFontInfo } from "../utils/style-property-compare";

export interface StyleCatalogEntry {
  folder: string;
  name: string;
  lines: string[];
}

export interface StyleCatalog {
  documentName: string;
  paragraphs: StyleCatalogEntry[];
  characters: StyleCatalogEntry[];
}

const NOTHING_ENUM = 1851876449;

function readProp(target: object, key: string): unknown {
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function isNothing(value: unknown): boolean {
  return value == null || value === "" || (typeof value === "number" && (value === NOTHING_ENUM || Number.isNaN(value)));
}

function safeName(target: object): string {
  const value = readProp(target, "name");
  return typeof value === "string" ? value.trim() : "";
}

function isPlaceholderStyle(name: string): boolean {
  const normalized = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return (
    normalized.startsWith("[nenhum") ||
    normalized.startsWith("[none") ||
    normalized.startsWith("[no paragraph") ||
    normalized.startsWith("[no character")
  );
}

function formatPt(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `${String(rounded).replace(".", ",")} pt`;
}

function measureLabel(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 10000) return "";
  return formatPt(value);
}

function namedObject(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  return safeName(value as object);
}

function alignmentLabel(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value !== "number") return "";
  const labels: Record<string, string> = {
    LEFT_ALIGN: "Esquerda",
    CENTER_ALIGN: "Centralizado",
    RIGHT_ALIGN: "Direita",
    LEFT_JUSTIFIED: "Justificado à esquerda",
    CENTER_JUSTIFIED: "Justificado ao centro",
    RIGHT_JUSTIFIED: "Justificado à direita",
    FULLY_JUSTIFIED: "Justificado",
  };
  try {
    const { Justification } = getInDesignModule() as { Justification?: Record<string, number> };
    const table = Justification || {};
    for (const key of Object.keys(labels)) {
      const code = table[key];
      if (typeof code === "number" && code === value) return labels[key];
    }
  } catch {
    // host sem enum
  }
  return "";
}

function leadingLabel(value: unknown): string {
  if (isNothing(value)) return "";
  if (isAutoLeadingValue(value)) return "Automática";
  if (typeof value === "string") return value.trim();
  const named = namedObject(value);
  if (named) return named;
  return measureLabel(value);
}

function boolLabel(value: unknown): string {
  if (typeof value !== "boolean") return "";
  return value ? "Sim" : "Não";
}

function pushLine(lines: string[], label: string, value: string): void {
  const text = value.trim();
  if (!text || isPlaceholderStyle(text)) return;
  lines.push(`${label}: ${text}`);
}

function describeStyle(style: object, kind: "paragraph" | "character"): string[] {
  const lines: string[] = [];
  const font = readFontInfo(style as ParagraphStyle);
  const fontLabel = [font.fontFamily, font.fontStyle].filter(Boolean).join(" ");
  pushLine(lines, "Baseado em", namedObject(readProp(style, "basedOn")));
  pushLine(lines, "Fonte", fontLabel);
  pushLine(lines, "Tamanho", measureLabel(readProp(style, "pointSize")));
  pushLine(lines, "Entrelinha", leadingLabel(readProp(style, "leading")));

  if (kind === "paragraph") {
    pushLine(lines, "Alinhamento", alignmentLabel(readProp(style, "justification")));
    pushLine(lines, "Espaço antes", measureLabel(readProp(style, "spaceBefore")));
    pushLine(lines, "Espaço depois", measureLabel(readProp(style, "spaceAfter")));
    pushLine(lines, "Recuo à esquerda", measureLabel(readProp(style, "leftIndent")));
    pushLine(lines, "Recuo à direita", measureLabel(readProp(style, "rightIndent")));
    pushLine(lines, "Recuo da primeira linha", measureLabel(readProp(style, "firstLineIndent")));
    pushLine(lines, "Idioma", namedObject(readProp(style, "appliedLanguage")));
    pushLine(lines, "Hifenização", boolLabel(readProp(style, "hyphenation")));
  }

  pushLine(lines, "Cor", namedObject(readProp(style, "fillColor")));
  const tint = readProp(style, "fillTint");
  if (typeof tint === "number" && tint >= 0 && tint < 100) {
    pushLine(lines, "Tom", `${String(Math.round(tint * 10) / 10).replace(".", ",")}%`);
  }
  pushLine(lines, "Overprint", boolLabel(readProp(style, "overprintFill")));

  const tracking = readProp(style, "tracking");
  if (typeof tracking === "number" && tracking !== 0 && Math.abs(tracking) <= 1000) {
    pushLine(lines, "Tracking", String(Math.round(tracking)));
  }
  const kerning = readProp(style, "kerningMethod");
  if (!isNothing(kerning) && isOpticalKerning(kerning)) {
    pushLine(lines, "Kerning", "Óptico");
  }

  if (lines.length === 0) {
    lines.push("Sem propriedades definidas neste estilo.");
  }
  return lines;
}

function collectBranch(
  styles: unknown,
  groups: unknown,
  styleKey: "paragraphStyles" | "characterStyles",
  groupKey: "paragraphStyleGroups" | "characterStyleGroups",
  folder: string,
  kind: "paragraph" | "character",
  depth: number,
  out: StyleCatalogEntry[]
): void {
  if (depth > 24) return;

  forEachCollectionItem<object>(styles, (style) => {
    if (readProp(style, "isValid") === false) return;
    const name = safeName(style);
    if (!name || isPlaceholderStyle(name)) return;
    out.push({ folder, name, lines: describeStyle(style, kind) });
  });

  forEachCollectionItem<object>(groups, (group) => {
    if (readProp(group, "isValid") === false) return;
    const groupName = safeName(group);
    const nextFolder = folder && groupName ? `${folder} / ${groupName}` : groupName || folder;
    collectBranch(
      readProp(group, styleKey),
      readProp(group, groupKey),
      styleKey,
      groupKey,
      nextFolder,
      kind,
      depth + 1,
      out
    );
  });
}

function sortEntries(entries: StyleCatalogEntry[]): StyleCatalogEntry[] {
  return entries.sort((a, b) => {
    const folder = a.folder.localeCompare(b.folder, "pt");
    if (folder !== 0) return folder;
    return a.name.localeCompare(b.name, "pt");
  });
}

export function readActiveStyleCatalog(): StyleCatalog {
  return runInDesignReadOnly("EDITORIAL AUTOCLOSE — Exportar estilos", () => {
    const doc = getActiveDocument() as Document & {
      paragraphStyleGroups?: unknown;
      characterStyleGroups?: unknown;
    };
    const paragraphs: StyleCatalogEntry[] = [];
    const characters: StyleCatalogEntry[] = [];
    collectBranch(
      doc.paragraphStyles,
      doc.paragraphStyleGroups,
      "paragraphStyles",
      "paragraphStyleGroups",
      "",
      "paragraph",
      0,
      paragraphs
    );
    collectBranch(
      doc.characterStyles,
      doc.characterStyleGroups,
      "characterStyles",
      "characterStyleGroups",
      "",
      "character",
      0,
      characters
    );
    return {
      documentName: doc.name || "documento",
      paragraphs: sortEntries(paragraphs),
      characters: sortEntries(characters),
    };
  });
}
