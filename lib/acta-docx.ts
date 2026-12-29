/**
 * Kit para las Actas de Inicio y de Cierre con el diseño de la plantilla
 * corporativa (lib/templates/acta.docx, «Plantilla Acta de Cierre de Proyecto»).
 *
 * De la plantilla se conservan estilos, encabezado (logo, título, código de
 * formato, proyecto, fecha y paginación), pie «USO RESTRINGIDO», numeración y
 * márgenes. El cuerpo se arma aquí con los mismos formatos de párrafo y de
 * tabla que usa la plantilla (Arial, azul 0D4F8B, celdas E3F0FA, etc.).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { fitLogo, getLogo } from "./logo";

export const ACTA_TEMPLATE_PATH = join(process.cwd(), "lib", "templates", "acta.docx");

/** Caja del logo (px) en portada y encabezado, como en la plantilla. */
export const ACTA_LOGO_COVER_PX = 170;
export const ACTA_LOGO_HEADER_PX = 66;
const EMU_PER_PX = 9525;

/** Ancho útil de la página (carta, márgenes de 1080 twips). */
export const ACTA_W = 10080;

const NAVY = "0D4F8B";
const BLUE = "1A6FB4";
const CYAN = "3AA8D8";
const TEXT = "2B2B2B";
const MUTED = "5F7F9F";
const GRAY = "909090";
const LIGHT = "E3F0FA";
const HAIR = "B7C9DA";
const OK = "1E7B45";
const WARN = "B03A2E";

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caracteres de control que no admite XML 1.0 (vienen a veces de Asana).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/* ---------------------------------------------------------------- texto */

export interface RunOpts {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  size?: number; // medios puntos
}

export function run(text: string, o: RunOpts = {}): string {
  const size = o.size ?? 21;
  return (
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/>` +
    (o.bold ? "<w:b/><w:bCs/>" : `<w:b w:val="false"/><w:bCs w:val="false"/>`) +
    (o.italic ? "<w:i/><w:iCs/>" : "") +
    `<w:color w:val="${o.color ?? TEXT}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
  );
}

export interface ParaOpts {
  after?: number;
  before?: number;
  line?: number;
  align?: "left" | "center" | "both" | "right";
  keepNext?: boolean;
  indent?: number;
}

export function para(runs: string | string[], o: ParaOpts = {}): string {
  const r = Array.isArray(runs) ? runs.join("") : runs;
  const spacing =
    `<w:spacing w:after="${o.after ?? 120}" w:before="${o.before ?? 0}"` +
    (o.line ? ` w:line="${o.line}"` : "") +
    "/>";
  return (
    "<w:p><w:pPr>" +
    (o.keepNext ? "<w:keepNext/>" : "") +
    spacing +
    (o.indent ? `<w:ind w:left="${o.indent}"/>` : "") +
    (o.align ? `<w:jc w:val="${o.align}"/>` : "") +
    `</w:pPr>${r}</w:p>`
  );
}

/** Párrafo de texto normal (justificado, 10,5 pt), como el cuerpo de la plantilla. */
export function body(text: string, o: ParaOpts = {}): string {
  return para(run(text), { after: 120, line: 288, align: "both", ...o });
}

/** «Etiqueta: texto» con la etiqueta en negrita. */
export function labeled(label: string, text: string, o: ParaOpts = {}): string {
  return para([run(label, { bold: true }), run(text ? ` ${text}` : "")], {
    after: 120,
    line: 288,
    align: "both",
    ...o,
  });
}

/** Título de sección (estilo Título 1 de la plantilla). */
export function heading(text: string): string {
  return (
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:keepNext/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
  );
}

/** Subtítulo dentro de una sección (negrita azul). */
export function subheading(text: string): string {
  return para(run(text, { bold: true, color: NAVY, size: 21 }), { before: 120, after: 60, keepNext: true });
}

/** Nota pequeña en cursiva gris azulada (leyendas). */
export function note(text: string, o: ParaOpts = {}): string {
  return para(run(text, { italic: true, color: MUTED, size: 16 }), { before: 60, after: 120, line: 288, ...o });
}

/** Viñeta (lista de la plantilla, numId 2). */
export function bullet(text: string): string {
  return (
    `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>` +
    `<w:spacing w:after="60" w:line="276"/></w:pPr>${run(text)}</w:p>`
  );
}

/** Ítem numerado «1. texto» con sangría francesa. */
export function numbered(n: number, text: string): string {
  return (
    `<w:p><w:pPr><w:spacing w:after="60" w:line="276"/><w:ind w:left="567" w:hanging="340"/></w:pPr>` +
    `${run(`${n}.`, { bold: true, color: NAVY })}<w:r><w:tab/></w:r>${run(text)}</w:p>`
  );
}

export function pageBreak(): string {
  return `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
}

export function spacer(after = 120): string {
  return `<w:p><w:pPr><w:spacing w:after="${after}"/></w:pPr></w:p>`;
}

/** Aviso en rojo de la parte interna (no va al cliente). */
export function internalBanner(text: string): string {
  return para(run(text, { bold: true, color: WARN, size: 18 }), { after: 60 });
}

/* --------------------------------------------------------------- tablas */

const BORDERS =
  `<w:tcBorders><w:top w:val="single" w:color="${HAIR}" w:sz="4"/><w:left w:val="single" w:color="${HAIR}" w:sz="4"/>` +
  `<w:bottom w:val="single" w:color="${HAIR}" w:sz="4"/><w:right w:val="single" w:color="${HAIR}" w:sz="4"/></w:tcBorders>`;
const MARGINS =
  `<w:tcMar><w:top w:type="dxa" w:w="70"/><w:left w:type="dxa" w:w="110"/>` +
  `<w:bottom w:type="dxa" w:w="70"/><w:right w:type="dxa" w:w="110"/></w:tcMar>`;

export type CellKind = "header" | "label" | "section" | "body" | "status";

/** Contenido de celda: texto simple o párrafos ya armados (XML). */
export type CellContent = string | { xml: string };

export interface Cell {
  content: CellContent;
  kind?: CellKind;
  span?: number;
  align?: "left" | "center";
  /** Para kind "status": verde si está completo, azul si no. */
  done?: boolean;
  /** Texto más pequeño (18) en celdas de cuerpo. */
  small?: boolean;
}

function cellParagraph(text: string, c: Cell): string {
  const kind = c.kind ?? "body";
  const align = c.align ?? (kind === "header" || kind === "status" ? "center" : "left");
  const o: RunOpts =
    kind === "header"
      ? { bold: true, color: "FFFFFF", size: 19 }
      : kind === "label" || kind === "section"
        ? { bold: true, color: NAVY, size: 19 }
        : kind === "status"
          ? { bold: true, color: c.done ? OK : NAVY, size: 19 }
          : { color: TEXT, size: c.small ? 18 : 19 };
  const lines = text.split("\n");
  return lines.map((l) => para(run(l, o), { after: 30, align })).join("");
}

function cellXml(c: Cell, width: number): string {
  const kind = c.kind ?? "body";
  const fill = kind === "header" ? NAVY : kind === "label" || kind === "section" ? LIGHT : null;
  const inner =
    typeof c.content === "string" ? cellParagraph(c.content, c) : c.content.xml || para("", { after: 30 });
  return (
    `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/>` +
    (c.span && c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : "") +
    BORDERS +
    (fill ? `<w:shd w:fill="${fill}" w:color="auto" w:val="clear"/>` : "") +
    `${MARGINS}<w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`
  );
}

export interface TableOpts {
  /** Repite la primera fila en cada página. */
  headerRow?: boolean;
}

export function table(widths: number[], rows: Cell[][], o: TableOpts = {}): string {
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  const trs = rows
    .map((cells, i) => {
      let col = 0;
      const tcs = cells
        .map((c) => {
          const span = c.span ?? 1;
          const w = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
          col += span;
          return cellXml(c, w);
        })
        .join("");
      const header = o.headerRow && i === 0 ? "<w:tblHeader/>" : "";
      return `<w:tr><w:trPr><w:cantSplit/>${header}</w:trPr>${tcs}</w:tr>`;
    })
    .join("");
  const total = widths.reduce((a, b) => a + b, 0);
  return (
    `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="${total}"/>` +
    `<w:tblBorders><w:top w:val="single" w:color="auto" w:sz="4"/><w:left w:val="single" w:color="auto" w:sz="4"/>` +
    `<w:bottom w:val="single" w:color="auto" w:sz="4"/><w:right w:val="single" w:color="auto" w:sz="4"/>` +
    `<w:insideH w:val="single" w:color="auto" w:sz="4"/><w:insideV w:val="single" w:color="auto" w:sz="4"/></w:tblBorders>` +
    // El orden importa para Word: tblLayout va después de tblBorders.
    `<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${trs}</w:tbl>`
  );
}

/** Tabla de dos columnas «dato | valor» (identificación, soporte...). */
export function kvTable(rows: [string, string][], labelW = 3000, title?: string): string {
  const all: Cell[][] = [];
  if (title) all.push([{ content: title, kind: "header", span: 2 }]);
  for (const [k, v] of rows) all.push([{ content: k, kind: "label" }, { content: v }]);
  return table([labelW, ACTA_W - labelW], all);
}

/** Tabla con encabezado azul y filas de cuerpo. */
export function gridTable(headers: string[], widths: number[], rows: string[][]): string {
  return table(
    widths,
    [headers.map((h) => ({ content: h, kind: "header" as const })), ...rows.map((r) => r.map((v) => ({ content: v })))],
    { headerRow: true }
  );
}

/** Celda con la tarea y sus subtareas debajo, en texto pequeño. */
export function taskCellXml(name: string, subs: { name: string; done: boolean; level: number }[]): { xml: string } {
  const first = para(run(name, { size: 18 }), { after: 30 });
  const rest = subs
    .map((s) =>
      para(run(`${s.done ? "☒" : "☐"} ${s.name}`, { color: MUTED, size: 16 }), { after: 30, indent: 240 * s.level })
    )
    .join("");
  return { xml: first + rest };
}

export interface Signer {
  name: string;
  role: string;
  org: string;
}

/** Bloques de firma en dos columnas, con la línea superior azul de la plantilla. */
export function signaturesTable(signers: Signer[]): string {
  const half = ACTA_W / 2;
  const cell = (s: Signer | undefined) => {
    if (!s) return `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${half}"/></w:tcPr><w:p><w:pPr><w:keepNext/></w:pPr></w:p></w:tc>`;
    // keepNext en todos los párrafos: las firmas (y la línea de lugar y fecha
    // que sigue) no se separan entre páginas.
    return (
      `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${half}"/>${MARGINS}<w:vAlign w:val="bottom"/></w:tcPr>` +
      `<w:p><w:pPr><w:keepNext/><w:spacing w:after="0" w:before="120"/></w:pPr>${run(" ", { size: 20 })}<w:r><w:br/><w:br/><w:br/></w:r></w:p>` +
      `<w:p><w:pPr><w:keepNext/><w:pBdr><w:top w:val="single" w:color="${NAVY}" w:sz="6" w:space="4"/></w:pBdr>` +
      `<w:spacing w:after="20" w:before="60"/><w:jc w:val="center"/></w:pPr>${run(s.name || "[Nombre y apellido]", { bold: true, color: NAVY })}</w:p>` +
      para(run(s.role, { size: 18 }), { after: 10, align: "center", keepNext: true }) +
      para(run(s.org, { color: GRAY, size: 17 }), { after: 0, align: "center", keepNext: true }) +
      `</w:tc>`
    );
  };
  const rows: string[] = [];
  for (let i = 0; i < signers.length; i += 2) {
    rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(signers[i])}${cell(signers[i + 1])}</w:tr>`);
  }
  // Sin bordes: solo la línea de firma.
  const none = `<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>`;
  return (
    `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="${ACTA_W}"/><w:tblBorders>${none}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="${half}"/><w:gridCol w:w="${half}"/></w:tblGrid>${rows.join("")}</w:tbl>`
  );
}

/* --------------------------------------------------------------- portada */

export interface CoverOpts {
  titleLines: [string, string];
  project: string;
  ficha: [string, string][];
  tagline: string;
}

function logoDrawing(id: number, name: string, box: number, relId: string): string {
  const logo = getLogo();
  const size = logo ? fitLogo(logo, box) : { width: box, height: box };
  const cx = Math.round(size.width * EMU_PER_PX);
  const cy = Math.round(size.height * EMU_PER_PX);
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent t="0" r="0" b="0" l="0"/><wp:docPr id="${id}" name="${name}" descr="Logotipo Data Express Latinoamérica" title="Logo"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="" descr=""/>` +
    `<pic:cNvPicPr><a:picLocks noChangeAspect="1" noChangeArrowheads="1"/></pic:cNvPicPr></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}" cstate="none"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

export function cover(o: CoverOpts): string {
  return [
    spacer(300),
    `<w:p><w:pPr><w:spacing w:after="160"/><w:jc w:val="center"/></w:pPr>${logoDrawing(1, "logo-portada", ACTA_LOGO_COVER_PX, "rId11")}</w:p>`,
    para(run("◆   ◆   ◆", { color: CYAN, size: 20 }), { after: 220, align: "center" }),
    para(run(o.titleLines[0], { bold: true, color: NAVY, size: 44 }), { after: 0, align: "center" }),
    para(run(o.titleLines[1], { bold: true, color: NAVY, size: 44 }), { after: 0, align: "center" }),
    para(run(o.project, { bold: true, color: BLUE, size: 24 }), { after: 360, before: 120, align: "center" }),
    kvTable(o.ficha, 2800, "FICHA DEL DOCUMENTO"),
    para(run(o.tagline, { italic: true, color: MUTED, size: 18 }), { after: 100, before: 160, align: "center" }),
    pageBreak(),
  ].join("");
}

/* --------------------------------------------------------------- fechas */

const TZ = "America/Mexico_City";

/** "2027-01-05" → "5 de enero de 2027" (sin desfase por zona horaria). */
export function fmtLong(iso: string | null | undefined, fallback = "[DD de mes de AAAA]"): string {
  const d = parseDay(iso);
  if (!d) return fallback;
  return d.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** "2027-01-05" → "05/01/2027". */
export function fmtShort(iso: string | null | undefined, fallback = "[DD/MM/AAAA]"): string {
  const d = parseDay(iso);
  if (!d) return fallback;
  return d.toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
}

function parseDay(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return isNaN(d.getTime()) ? null : d;
}

/** Fecha de hoy en México como "AAAA-MM-DD". */
export function todayIso(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: TZ });
}

/** Días calendario de `a` a `b` (b − a). */
export function daysBetween(a: string, b: string): number | null {
  const x = parseDay(a);
  const y = parseDay(b);
  if (!x || !y) return null;
  return Math.round((y.getTime() - x.getTime()) / 86_400_000);
}

/* ------------------------------------------------------------- ensamblado */

export interface ActaDocOpts {
  title: string; // metadatos
  docTitle: string; // encabezado: "ACTA DE CIERRE DE PROYECTO"
  formCode: string; // "FO-PRY-001"
  project: string;
  code: string;
  dateLine: string; // "Fecha de cierre: 05/01/2027"
  body: string;
}

/** Llena la plantilla y devuelve el .docx. */
export async function renderActa(o: ActaDocOpts): Promise<Buffer> {
  const zip = await JSZip.loadAsync(readFileSync(ACTA_TEMPLATE_PATH));

  const docPath = "word/document.xml";
  const doc = await zip.file(docPath)!.async("string");
  const marker = "<w:p><w:r><w:t>{{BODY}}</w:t></w:r></w:p>";
  if (!doc.includes(marker)) throw new Error("Plantilla de acta inválida.");
  zip.file(docPath, doc.replace(marker, () => o.body));

  const headerPath = "word/header1.xml";
  let header = await zip.file(headerPath)!.async("string");
  const repl: Record<string, string> = {
    "{{DOC_TITLE}}": o.docTitle,
    "{{PROJECT}}": o.project,
    "{{CODE}}": o.code,
    "{{DATE_LINE}}": o.dateLine,
    "{{FORM_CODE}}": o.formCode,
  };
  for (const [k, v] of Object.entries(repl)) header = header.split(k).join(escapeXml(v));

  // Logo vigente del gestor (public/logo_dx.png) en portada y encabezado.
  const logo = getLogo();
  if (logo) {
    const ext = logo.format === "jpg" ? "jpeg" : logo.format;
    zip.remove("word/media/logo.png");
    zip.file(`word/media/logo.${ext}`, logo.buffer);
    for (const rel of ["word/_rels/document.xml.rels", "word/_rels/header1.xml.rels"]) {
      const xml = await zip.file(rel)!.async("string");
      zip.file(rel, xml.replace("media/logo.png", `media/logo.${ext}`));
    }
    const s = fitLogo(logo, ACTA_LOGO_HEADER_PX);
    const cx = Math.round(s.width * EMU_PER_PX);
    const cy = Math.round(s.height * EMU_PER_PX);
    header = header
      .replace(/<wp:extent cx="\d+" cy="\d+"\/>/, `<wp:extent cx="${cx}" cy="${cy}"/>`)
      .replace(/<a:ext cx="\d+" cy="\d+"\/>/, `<a:ext cx="${cx}" cy="${cy}"/>`);
  }
  zip.file(headerPath, header);

  const corePath = "docProps/core.xml";
  const core = await zip.file(corePath)!.async("string");
  const stamp = new Date().toISOString();
  zip.file(
    corePath,
    core
      .replace("{{TITLE}}", escapeXml(o.title))
      .replace(/(<dcterms:created[^>]*>)[^<]*/, `$1${stamp}`)
      .replace(/(<dcterms:modified[^>]*>)[^<]*/, `$1${stamp}`)
  );

  // Sin entradas de carpeta en el ZIP: OneDrive/SharePoint fallan al abrirlas.
  // (zip.remove de una carpeta borraría también su contenido; se quita solo la entrada.)
  for (const [name, entry] of Object.entries(zip.files)) if (entry.dir) delete zip.files[name];

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
