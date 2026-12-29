/**
 * Informe ejecutivo de portafolio en Word, a partir de la plantilla corporativa
 * lib/templates/informe-ejecutivo.docx (Plantilla de informe de Data Express).
 *
 * Se conserva el archivo de la plantilla tal cual (estilos, encabezado, pie,
 * portada, logo, numeración) y solo se reemplaza el contenido: los textos de
 * cada párrafo y las filas de cada tabla se regeneran con los datos del
 * informe, clonando el formato de las filas de ejemplo de la plantilla.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import {
  CHART_CONTENT_TYPE,
  CHART_REL_TYPE,
  buildBarChartXml,
  buildPieChartXml,
  buildStackedBarChartXml,
  chartHeightInches,
  chartParagraph,
  type BarDatum,
} from "./informe-chart";
import {
  type PortfolioReport,
  type ProjectStatus,
  type ReportProject,
} from "./portfolio-report";

export const TEMPLATE_PATH = join(process.cwd(), "lib", "templates", "informe-ejecutivo.docx");

// ── Utilidades XML ──────────────────────────────────────────────────────────

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Divide un fragmento en sus elementos de primer nivel <w:p>, <w:tbl> y <w:sectPr>. */
export function splitTopLevel(xml: string): string[] {
  const out: string[] = [];
  const open = /<(w:p|w:tbl|w:sectPr)(?=[\s>/])/g;
  let pos = 0;
  while (true) {
    open.lastIndex = pos;
    const m = open.exec(xml);
    if (!m) break;
    const tag = m[1];
    const start = m.index;
    const tagRe = new RegExp(`<(/?)${tag}(?=[\\s>/])`, "g");
    tagRe.lastIndex = start;
    let depth = 0;
    let end = -1;
    while (true) {
      const t = tagRe.exec(xml);
      if (!t) throw new Error(`XML mal formado cerca de <${tag}>`);
      const gt = xml.indexOf(">", t.index);
      if (t[1] === "/") {
        depth--;
        if (depth === 0) {
          end = gt + 1;
          break;
        }
      } else if (xml[gt - 1] === "/") {
        if (depth === 0) {
          end = gt + 1;
          break;
        }
      } else {
        depth++;
      }
      tagRe.lastIndex = gt + 1;
    }
    out.push(xml.slice(start, end));
    pos = end;
  }
  return out;
}

/** Texto visible de un fragmento. */
export function plainText(xml: string): string {
  return Array.from(xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g))
    .map((m) => m[1])
    .join("");
}

/** Reemplaza el texto de los <w:t> en orden (los sobrantes se dejan igual). */
export function setTexts(xml: string, texts: string[]): string {
  let i = 0;
  return xml.replace(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g, (orig) => {
    if (i >= texts.length) return orig;
    return `<w:t xml:space="preserve">${escapeXml(texts[i++])}</w:t>`;
  });
}

/** Pone un valor en una celda (una sola línea de texto). */
function setCell(cell: string, value: string): string {
  if (/<w:t[\s>]/.test(cell)) return setTexts(cell, [value]);
  if (!value) return cell;
  // Celda sin texto en la plantilla: se agrega un run antes del cierre del párrafo.
  return cell.replace(
    /<\/w:p>/,
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/><w:color w:val="2B2B2B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r></w:p>`
  );
}

/** Rellena las celdas de una fila; `null` deja la celda como está. */
function fillRow(row: string, values: (string | null)[]): string {
  let i = 0;
  return row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g, (cell) => {
    const v = values[i++];
    return v === null || v === undefined ? cell : setCell(cell, v);
  });
}

interface ParsedTable {
  head: string;
  rows: string[];
}

function parseTable(tbl: string): ParsedTable {
  const first = tbl.indexOf("<w:tr");
  const rows = Array.from(tbl.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  return { head: tbl.slice(0, first), rows };
}

function buildTable(head: string, rows: string[]): string {
  return `${head}${rows.join("")}</w:tbl>`;
}

/**
 * Regenera el cuerpo de una tabla: conserva la fila de encabezado (opcionalmente
 * con textos nuevos), clona la primera fila de datos para cada fila nueva y,
 * si se indica, usa la última fila de la plantilla como fila de totales.
 */
export interface CellStyle {
  /** Color de fondo de la celda (hex sin #). */
  fill: string;
  /** Color del texto (hex sin #). */
  color: string;
  bold?: boolean;
}

/** Aplica fondo y color de texto a una celda. */
export function styleCell(cell: string, st: CellStyle): string {
  const shd = `<w:shd w:val="clear" w:color="auto" w:fill="${st.fill}"/>`;
  let out = cell.replace(/<w:shd\b[^>]*\/>/, "");
  // Orden del esquema en tcPr: tcW, gridSpan, vMerge, tcBorders, shd, noWrap, tcMar…
  if (out.includes("</w:tcBorders>")) out = out.replace("</w:tcBorders>", `</w:tcBorders>${shd}`);
  else if (/<w:tcW\b[^>]*\/>/.test(out)) out = out.replace(/(<w:tcW\b[^>]*\/>)/, `$1${shd}`);
  else out = out.replace("<w:tcPr>", `<w:tcPr>${shd}`);
  return out.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/g, (_all, inner: string) => {
    let r = inner
      .replace(/<w:color\b[^>]*\/>/, "")
      .replace(/<w:b\b[^>]*\/>/, "")
      .replace(/<w:bCs\b[^>]*\/>/, "");
    const bold = st.bold ? "<w:b/><w:bCs/>" : "";
    // Orden en rPr: rFonts, b, bCs, …, color, sz.
    r = /<w:rFonts\b[^>]*\/>/.test(r)
      ? r.replace(/(<w:rFonts\b[^>]*\/>)/, `$1${bold}`)
      : `${bold}${r}`;
    r = /<w:sz\b/.test(r)
      ? r.replace(/<w:sz\b/, `<w:color w:val="${st.color}"/><w:sz`)
      : `${r}<w:color w:val="${st.color}"/>`;
    return `<w:rPr>${r}</w:rPr>`;
  });
}

function styleRow(row: string, styles: (CellStyle | null)[]): string {
  let i = 0;
  return row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g, (cell) => {
    const st = styles[i++];
    return st ? styleCell(cell, st) : cell;
  });
}

function regenTable(
  tbl: string,
  data: string[][],
  opts: {
    header?: (string | null)[];
    total?: string[];
    /** Estilo por celda de cada fila de datos (null = el de la plantilla). */
    styles?: (CellStyle | null)[][];
  } = {}
): string {
  const { head, rows } = parseTable(tbl);
  const header = opts.header ? fillRow(rows[0], opts.header) : rows[0];
  const sample = rows[1];
  const out = [
    header,
    ...data.map((d, i) => {
      const row = fillRow(sample, d);
      return opts.styles?.[i] ? styleRow(row, opts.styles[i]) : row;
    }),
  ];
  if (opts.total) out.push(fillRow(rows[rows.length - 1], opts.total));
  return buildTable(head, out);
}

/**
 * Inserta una columna nueva en `at` clonando la celda de la columna anterior en
 * cada fila, y reparte los anchos indicados (twips) entre todas las columnas.
 */
export function insertColumn(tbl: string, at: number, widths: number[]): string {
  const grid = `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
  let out = tbl.replace(/<w:tblGrid>[\s\S]*?<\/w:tblGrid>/, grid);
  out = out.replace(/<w:tr[\s>][\s\S]*?<\/w:tr>/g, (row) => {
    const cs = Array.from(row.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)).map((m) => m[0]);
    if (cs.length !== widths.length - 1) return row;
    const next = [...cs.slice(0, at), cs[at - 1], ...cs.slice(at)].map((c, i) =>
      c.replace(/<w:tcW\b[^>]*\/>/, `<w:tcW w:type="dxa" w:w="${widths[i]}"/>`)
    );
    const first = row.indexOf("<w:tc>");
    const last = row.lastIndexOf("</w:tc>") + "</w:tc>".length;
    return row.slice(0, first) + next.join("") + row.slice(last);
  });
  return out;
}

/** Cambia solo algunas filas de una tabla existente (índice → valores). */
function editRows(tbl: string, edits: Record<number, (string | null)[]>): string {
  const { head, rows } = parseTable(tbl);
  return buildTable(
    head,
    rows.map((r, i) => (edits[i] ? fillRow(r, edits[i]) : r))
  );
}

// ── Formato de textos ────────────────────────────────────────────────────────

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** "2026-10-05" → "05/10/2026". */
export function dmy(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** "2026-10-05" → "05/10". */
function dm(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** "a", "a y b", "a, b y c". */
export function joinEs(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

const NUM_WORDS = [
  "Ningún", "Un", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve", "Diez",
];
function numCap(n: number): string {
  return n <= 10 ? NUM_WORDS[n] : String(n);
}
/** 2 → "dos" (1 → "uno"); de 11 en adelante, la cifra. */
function numWord(n: number): string {
  if (n === 1) return "uno";
  return n <= 10 ? NUM_WORDS[n].toLowerCase() : String(n);
}

function pct(a: number, b: number): string {
  return b ? `${Math.round((a / b) * 100)}%` : "—";
}

const CODE_RE = /\b[A-Z]{2,3}-(?:\d{2}|[A-Z]{2})-(?:[A-Z]{2}|\d{2})-\d{3}\b/;

/** Código del proyecto ("MX-26-DS-008"), o lo que va antes de ":", o el nombre corto. */
export function projectCode(name: string): string {
  const code = name.match(CODE_RE);
  if (code) return code[0];
  const i = name.indexOf(":");
  if (i > 0 && i <= 24) return name.slice(0, i).trim();
  return name.length > 40 ? `${name.slice(0, 37).trim()}…` : name;
}

/** Descripción del proyecto sin el código. */
function projectTitle(name: string): string {
  const code = name.match(CODE_RE);
  if (code) {
    const rest = name.slice((code.index ?? 0) + code[0].length).replace(/^[\s:–-]+/, "").trim();
    if (rest) return rest;
  }
  const i = name.indexOf(":");
  return i > 0 && i <= 24 ? name.slice(i + 1).trim() : name;
}

/** Estado del proyecto en Asana con su color (verde, amarillo, rojo, azul). */
export const STATUS_STYLE: Record<string, { label: string } & CellStyle> = {
  on_track: { label: "En curso", fill: "E3F4EA", color: "1B7F3B", bold: true },
  at_risk: { label: "En riesgo", fill: "FFF4D6", color: "9A6700", bold: true },
  off_track: { label: "Fuera de curso", fill: "FDE7E7", color: "B42318", bold: true },
  on_hold: { label: "En pausa", fill: "E6EEF9", color: "1A6FB4", bold: true },
  complete: { label: "Completado", fill: "E3F4EA", color: "1B7F3B", bold: true },
  dropped: { label: "Descartado", fill: "EDEDED", color: "52514E", bold: true },
};

const NO_STATUS: { label: string } & CellStyle = {
  label: "Sin estatus",
  fill: "F2F2F2",
  color: "6B6B6B",
};

function statusStyle(s: ProjectStatus) {
  return (s && STATUS_STYLE[s]) || NO_STATUS;
}

/** Estado del proyecto en Asana: "En curso", "Fuera de curso"… */
export function statusCell(p: Pick<ReportProject, "status">): string {
  return statusStyle(p.status).label;
}

/** Anchos (twips) de la tabla de finalizados: País sin cortar palabras (total 10080). */
const FINISHED_TABLE_WIDTHS = [1450, 3030, 1600, 1450, 1150, 1400];
/** Anchos de la tabla de indicadores con "Periodo anterior" (total 10080). */
const INDICATOR_TABLE_WIDTHS = [2250, 900, 1350, 1500, 1050, 3030];
/** Anchos de la tabla de riesgos con "Responsable" (total 10080). */
const FINDINGS_TABLE_WIDTHS = [600, 4430, 1050, 2000, 2000];

/** Color del estado de un indicador. */
function stateStyle(state: string): CellStyle | null {
  if (state === "Cumple") return { fill: "E3F4EA", color: "1B7F3B", bold: true };
  if (state === "En riesgo") return { fill: "FFF4D6", color: "9A6700", bold: true };
  if (state === "No cumple") return { fill: "FDE7E7", color: "B42318", bold: true };
  return null;
}

/** Cambia los anchos de columna de una tabla (rejilla y celdas). */
export function setColumnWidths(tbl: string, widths: number[]): string {
  const grid = `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
  return tbl
    .replace(/<w:tblGrid>[\s\S]*?<\/w:tblGrid>/, grid)
    .replace(/<w:tr[\s>][\s\S]*?<\/w:tr>/g, (row) => {
      let i = 0;
      return row.replace(/<w:tcW\b[^>]*\/>/g, (tcw) =>
        i < widths.length ? `<w:tcW w:type="dxa" w:w="${widths[i++]}"/>` : tcw
      );
    });
}

/** Párrafo con varios tramos de texto (negrita / color) sobre un párrafo de la plantilla. */
function richParagraph(tpl: string, parts: { text: string; bold?: boolean; color?: string }[]): string {
  const pPr = tpl.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? "";
  const base = tpl.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? "";
  const runs = parts
    .map(({ text, bold, color }) => {
      let rp = base.replace(/<w:b\b[^>]*\/>|<w:bCs\b[^>]*\/>/g, "");
      if (bold) rp = rp.replace(/(<w:rFonts\b[^>]*\/>)/, "$1<w:b/><w:bCs/>");
      if (color) rp = rp.replace(/<w:color\b[^>]*\/>/, `<w:color w:val="${color}"/>`);
      return `<w:r><w:rPr>${rp}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
    })
    .join("");
  return `<w:p>${pPr}${runs}</w:p>`;
}

/** Anchos (twips) de la Tabla 1 con la columna "Descartados" (total 10080). */
const COUNTRY_TABLE_WIDTHS = [2330, 1000, 1450, 1450, 1150, 1400, 1300];

/** Anchos (twips) de la Tabla 3 con la columna "Último estatus" (total 10080). */
const OPEN_TABLE_WIDTHS = [1300, 2410, 1400, 1150, 1250, 1150, 1420];
/** Anchos finales de la Tabla 3 con "% Avance" después de "Entrega" (total 10080). */
const OPEN_TABLE_WIDTHS_PCT = [1250, 1720, 1420, 1180, 900, 1150, 1180, 1280];

function situation(p: ReportProject): string {
  if (p.overdue && p.daysLate != null) {
    return `Vencido ${p.daysLate} ${plural(p.daysLate, "día", "días")}`;
  }
  if (!p.dueOn) {
    return p.status === "off_track" || p.status === "at_risk"
      ? "En riesgo; sin fecha de entrega"
      : "Sin fecha de entrega";
  }
  if (p.daysLeft === 0) return "Vence hoy";
  if (p.daysLeft != null) {
    const base = `En plazo (faltan ${p.daysLeft} ${plural(p.daysLeft, "día", "días")})`;
    return p.status === "off_track" || p.status === "at_risk" ? `En riesgo; ${base.toLowerCase()}` : base;
  }
  return "—";
}

function deviation(p: ReportProject): string {
  if (p.daysLate == null) return "Sin fecha comprometida";
  if (p.daysLate <= 0) return "En tiempo";
  return `+${p.daysLate} ${plural(p.daysLate, "día", "días")}`;
}

function countryOrder(a: ReportProject, b: ReportProject): number {
  return a.country.localeCompare(b.country, "es");
}

// ── Contenido del informe ────────────────────────────────────────────────────

export interface InformeOptions {
  /** Quien elabora el informe (usuario conectado a Asana). */
  elaboro?: string | null;
  /** Sección del gestor desde la que se generó (para el anexo B). */
  section?: string | null;
  /** Informe del periodo anterior (misma duración) para comparar indicadores. */
  previous?: PortfolioReport | null;
  /** Código del documento (por defecto PMO-IMP-AAAA o PMO-DS-AAAA). */
  code?: string | null;
}

/** Meta institucional de cumplimiento de cierres (porcentaje). */
export const GOAL_PCT = 80;

/**
 * Código del documento: PMO-IMP-AAAA para implementaciones y PMO-DS-AAAA para
 * desarrollo (año del mes final del periodo).
 */
export function documentCode(r: PortfolioReport, opts: InformeOptions = {}): string {
  if (opts.code?.trim()) return opts.code.trim();
  const year = (r.monthTo || r.month).slice(0, 4);
  const hint = `${opts.section ?? ""} ${r.portfolioName}`.toUpperCase();
  if (/GLOBAL/.test(hint)) return `PMO-GLOBAL-${year}`;
  return /IMP/.test(hint) ? `PMO-IMP-${year}` : `PMO-DS-${year}`;
}

/**
 * Índices de los elementos del cuerpo de la plantilla que se reemplazan, con
 * un fragmento del texto esperado para detectar si la plantilla cambió.
 */
export const TEMPLATE_MAP = {
  coverTitle: [4, "Informe ejecutivo"],
  coverSubtitle: [5, "Proyectos finalizados y pendientes"],
  coverTable: [7, "Tipo de informe"],
  reportNo: [9, "Informe No."],
  signatures: [11, "ELABORÓ"],
  distribution: [14, "Destinatario"],
  summary: [30, "Este informe presenta"],
  kpis: [32, "Proyectos en el portafolio"],
  intro: [35, "agrupa los proyectos"],
  objective: [37, "Objetivo."],
  scope: [38, "Alcance."],
  methodology: [41, "Fuente"],
  limitations: [43, "Limitaciones."],
  countryIntro: [46, "Distribución de los"],
  countryTable: [48, "Finalizados en"],
  countrySource: [49, "Fuente:"],
  finishedHeading: [50, "5.2 Proyectos finalizados"],
  finishedIntro: [51, ""],
  finishedCaption: [52, "Tabla 2."],
  finishedTable: [53, "Desviación"],
  finishedSource: [54, "Fuente:"],
  openIntro: [56, ""],
  openCaption: [57, "Tabla 3."],
  openTable: [58, "Situación"],
  openSource: [59, "Fuente:"],
  indicators: [62, "Indicador"],
  indicatorsSource: [63, "Fuente:"],
  findings: [65, "Hallazgo"],
  conclusions: [67, ""],
  actions: [73, "Acción recomendada"],
  decision: [75, "Decisión solicitada"],
  annexes: [78, "Anexo"],
  ref1: [80, "Asana, consultado"],
  changes: [83, "Descripción del cambio"],
} as const;


interface Ctx {
  r: PortfolioReport;
  elaboro: string;
  owner: string;
  cut: string;
  /** "octubre" */
  mes: string;
  /** "mes" o "periodo" (rango de meses). */
  periodo: string;
  /** "octubre de 2026" */
  mesDe: string;
  /** "octubre 2026" */
  mesAnio: string;
  year: string;
  finishedByCountry: ReportProject[];
  openByCountry: ReportProject[];
  overdue: ReportProject[];
  overdueGreen: ReportProject[];
  red: ReportProject[];
  noDue: ReportProject[];
  stale: ReportProject[];
  late: ReportProject[];
  onTime: ReportProject[];
  upcoming: ReportProject[];
  /** Código del documento (PMO-IMP-2026 / PMO-DS-2026). */
  code: string;
  /** Contexto del periodo anterior, si se pudo calcular. */
  prev: Ctx | null;
  /** Periodo anterior con año ("octubre 2026", "julio–septiembre 2026"). */
  prevMes: string;
}

function context(r: PortfolioReport, opts: InformeOptions): Ctx {
  const base = baseContext(r, opts);
  // Sin actividad en el periodo anterior (por ejemplo, antes de que existiera
  // el portafolio) no hay contra qué comparar: se omite la comparación.
  const pr = opts.previous;
  const hasPrev =
    !!pr && (pr.summary.finished > 0 || pr.monthClosure.planned > 0 || pr.summary.discarded > 0);
  const prev = hasPrev ? baseContext(pr!, { ...opts, previous: null }) : null;
  // Siempre con año ("octubre 2026", "enero–diciembre 2025") para no confundir
  // el periodo anterior con el del informe.
  return { ...base, prev, prevMes: prev?.mesAnio ?? "" };
}

function baseContext(r: PortfolioReport, opts: InformeOptions): Ctx {
  const [year, month] = r.month.split("-");
  const [yearTo, monthTo] = (r.monthTo || r.month).split("-");
  // Un mes: "octubre". Rango del mismo año: "octubre–diciembre". Rango entre
  // años: "noviembre 2025–enero 2026" (ya incluye el año).
  const isRange = (r.months ?? 1) > 1;
  const crossYear = isRange && yearTo !== year;
  const mes = !isRange
    ? MONTHS[Number(month) - 1]
    : crossYear
      ? `${MONTHS[Number(month) - 1]} ${year}–${MONTHS[Number(monthTo) - 1]} ${yearTo}`
      : `${MONTHS[Number(month) - 1]}–${MONTHS[Number(monthTo) - 1]}`;
  const open = r.pending;
  const overdue = open
    .filter((p) => p.overdue)
    .sort((a, b) => (b.daysLate ?? 0) - (a.daysLate ?? 0));
  const today = r.generatedOn;
  const thirtyDaysAgo = (() => {
    const [y, m, d] = today.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d - 30));
    return t.toISOString().slice(0, 10);
  })();
  return {
    r,
    elaboro: (opts.elaboro || r.portfolioOwner || "PMO Data Express").trim(),
    owner: (r.portfolioOwner || opts.elaboro || "Propietario del portafolio").trim(),
    cut: dmy(today),
    mes,
    mesDe: crossYear ? mes : `${mes} de ${year}`,
    mesAnio: crossYear ? mes : `${mes} ${year}`,
    periodo: isRange ? "periodo" : "mes",
    year: today.slice(0, 4),
    finishedByCountry: [...r.finished].sort(
      (a, b) => countryOrder(a, b) || (a.completedOn ?? "").localeCompare(b.completedOn ?? "")
    ),
    openByCountry: [...open].sort(
      (a, b) =>
        countryOrder(a, b) ||
        Number(b.overdue) - Number(a.overdue) ||
        (b.daysLate ?? 0) - (a.daysLate ?? 0) ||
        (a.dueOn ? 0 : 1) - (b.dueOn ? 0 : 1) ||
        (a.dueOn ?? "").localeCompare(b.dueOn ?? "")
    ),
    overdue,
    overdueGreen: overdue.filter((p) => p.status === "on_track"),
    red: open.filter((p) => p.status === "off_track"),
    noDue: open.filter((p) => !p.dueOn),
    stale: open.filter((p) => !p.statusDate || p.statusDate < thirtyDaysAgo),
    late: r.finished.filter((p) => p.onTime === false),
    onTime: r.finished.filter((p) => p.onTime === true),
    upcoming: open.filter((p) => p.daysLeft != null && p.daysLeft <= 14),
    code: documentCode(r, opts),
    prev: null,
    prevMes: "",
  };
}

// ── Lectura ejecutiva: meta, tendencia y semáforo ────────────────────────────

/** % entero, o null sin base. */
function pctNum(a: number, b: number): number | null {
  return b > 0 ? Math.round((a / b) * 100) : null;
}

/** % de cierres en fecha del periodo (sobre cierres con fecha comprometida). */
function onTimePct(c: Ctx): number | null {
  return pctNum(c.onTime.length, c.onTime.length + c.late.length);
}

function goalState(v: number | null): string {
  if (v == null) return "—";
  return v >= GOAL_PCT ? "Cumple" : v >= 50 ? "En riesgo" : "No cumple";
}

/** "▲ +10 pts" / "▼ −5" / "= sin cambio" (cur y prev en la misma unidad). */
function trend(cur: number | null, prev: number | null, unit = ""): string {
  if (cur == null || prev == null) return "";
  const d = cur - prev;
  if (d === 0) return "= sin cambio";
  return `${d > 0 ? "▲ +" : "▼ −"}${Math.abs(d)}${unit}`;
}

/** Celda "Periodo anterior": valor previo y tendencia. */
function prevCell(c: Ctx, cur: number | null, prev: number | null, fmt: (v: number) => string, unit = ""): string {
  if (!c.prev) return "Sin dato";
  if (prev == null) return "Sin dato";
  const t = trend(cur, prev, unit);
  return t ? `${fmt(prev)} (${t})` : fmt(prev);
}

export type HealthLevel = "VERDE" | "AMARILLO" | "ROJO";

/**
 * Semáforo general del portafolio:
 *   ROJO: algún indicador con meta por debajo del 50% o más del 30% de los
 *         abiertos vencidos.
 *   VERDE: indicadores con meta en o sobre el 80%, máximo 10% de abiertos
 *          vencidos y ningún proyecto en rojo.
 *   AMARILLO: el resto.
 */
export function portfolioHealth(c: Ctx): { level: HealthLevel; color: string; reasons: string[] } {
  const closure = c.r.monthClosure.pct;
  const onTime = onTimePct(c);
  const open = c.r.pending.length;
  const overdueShare = open ? c.overdue.length / open : 0;
  const metas = [closure, onTime].filter((v): v is number => v != null);
  const reasons: string[] = [];
  if (closure != null) reasons.push(`cierre de programados ${closure}% (meta ${GOAL_PCT}%)`);
  if (onTime != null) reasons.push(`cierres en fecha ${onTime}%`);
  if (c.overdue.length) reasons.push(`${c.overdue.length} de ${open} abiertos vencidos`);
  if (c.red.length) reasons.push(`${c.red.length} en rojo`);
  let level: HealthLevel = "AMARILLO";
  if (metas.some((v) => v < 50) || overdueShare > 0.3) level = "ROJO";
  else if (metas.every((v) => v >= GOAL_PCT) && overdueShare <= 0.1 && c.red.length === 0) level = "VERDE";
  const color = level === "VERDE" ? "1B7F3B" : level === "ROJO" ? "B42318" : "B7791F";
  return { level, color, reasons };
}


function rangeA(values: number[]): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? `${min}` : `${min} a ${max}`;
}


function codes(ps: ReportProject[]): string {
  return joinEs(ps.map((p) => projectCode(p.name)));
}

/** Mensaje principal del resumen ejecutivo (después del semáforo). */
function headlineText(c: Ctx): string {
  const s = c.r.summary;
  const mc = c.r.monthClosure;
  const parts: string[] = [];
  const pm = c.prev?.r.monthClosure.pct ?? null;
  if (mc.planned) {
    parts.push(
      `En ${c.mes} se cerraron ${mc.plannedClosed} de ${mc.planned} ${plural(mc.planned, "proyecto programado", "proyectos programados")} (${mc.pct}%; meta ${GOAL_PCT}%)` +
        (c.prev && pm != null ? `, frente a ${pm}% en ${c.prevMes}.` : ".")
    );
  } else {
    parts.push(`En ${c.mes} no había proyectos programados para cerrar.`);
  }
  const pf = c.prev ? c.prev.r.summary.finished : null;
  const ot = onTimePct(c);
  parts.push(
    `Se ${plural(s.finished, "finalizó 1 proyecto", `finalizaron ${s.finished} proyectos`)}` +
      (pf != null ? ` (${pf} en ${c.prevMes})` : "") +
      (ot != null ? `; ${ot}% de los cierres fue en fecha.` : ".")
  );
  let open = s.pending === 0 ? "No quedan proyectos abiertos" : `Quedan ${s.pending} abiertos`;
  if (s.pending) {
    const bits: string[] = [];
    bits.push(c.overdue.length ? `${c.overdue.length} ${plural(c.overdue.length, "vencido", "vencidos")}` : "ninguno vencido");
    if (c.red.length) bits.push(`${c.red.length} en rojo`);
    open += `: ${joinEs(bits)}`;
  }
  parts.push(`${open}.`);
  if (s.discarded) {
    parts.push(`${plural(s.discarded, "Se descartó 1 proyecto", `Se descartaron ${s.discarded} proyectos`)} en el ${c.periodo}.`);
  }
  return parts.join(" ");
}

/** Hasta 3 riesgos principales (los hallazgos de mayor impacto). */
function topRisks(c: Ctx): string[] {
  const rank: Record<string, number> = { Alto: 0, Medio: 1, Bajo: 2 };
  return findingRows(c)
    .map((f, i) => ({ text: f[1], impact: f[2], owner: f[3], i }))
    .sort((a, b) => rank[a.impact] - rank[b.impact] || a.i - b.i)
    .slice(0, 3)
    .map((x) => `${x.text} Impacto ${x.impact.toLowerCase()}; responsable: ${x.owner}.`);
}

function introText(c: Ctx): string {
  const countries = c.r.byCountry.map((x) => x.country);
  return (
    `El portafolio ${c.r.portfolioName}${c.r.portfolioOwner ? ` (propietario: ${c.r.portfolioOwner})` : ""} agrupa los proyectos de desarrollo e implementación de Data Express Latinoamérica, organizados en sub-portafolios por país o región` +
    (countries.length ? `: ${joinEs(countries)}.` : ".") +
    ` Este informe ofrece una vista ejecutiva de lo finalizado en ${c.mesDe} y de lo que sigue pendiente, por país.`
  );
}

function limitationsText(c: Ctx): string {
  const parts = [" El análisis depende de que Asana esté actualizado."];
  if (c.noDue.length > 0) {
    parts.push(
      `${c.noDue.length} ${plural(c.noDue.length, "proyecto abierto no tiene", "proyectos abiertos no tienen")} fecha de entrega.`
    );
  }
  if (c.stale.length > 0) {
    parts.push(
      `${c.stale.length} ${plural(c.stale.length, "proyecto abierto no publica", "proyectos abiertos no publican")} estatus desde hace más de 30 días.`
    );
  }
  if (c.r.bulkClosures.length > 0) {
    const total = c.r.bulkClosures.reduce((a, b) => a + b.count, 0);
    parts.push(
      `${total} proyectos se cerraron en bloque (${joinEs(c.r.bulkClosures.map((b) => `${b.count} el ${dmy(b.date)}`))}), por lo que su fecha de cierre puede no ser la de terminación real.`
    );
  }
  parts.push(`Los días de retraso se calculan al ${c.cut}.`);
  return parts.join(" ");
}

function finishedIntroText(c: Ctx): string {
  const n = c.r.finished.length;
  const d = c.r.discarded.length;
  const disc = d
    ? ` Además, ${plural(d, "se descartó 1 proyecto", `se descartaron ${d} proyectos`)} (${codes(c.r.discarded)}).`
    : "";
  if (n === 0) return `No se finalizaron proyectos en ${c.mesDe}.${disc}`;
  const pieces: string[] = [];
  if (c.onTime.length) pieces.push(`${numWord(c.onTime.length)} en tiempo`);
  if (c.late.length) {
    pieces.push(
      `${numWord(c.late.length)} con ${rangeA(c.late.map((p) => p.daysLate ?? 0))} ${plural(Math.max(...c.late.map((p) => p.daysLate ?? 0)), "día", "días")} de retraso`
    );
  }
  const noDate = n - c.onTime.length - c.late.length;
  if (noDate) pieces.push(`${numWord(noDate)} sin fecha comprometida`);
  return `${numCap(n)} ${plural(n, "proyecto cerró", "proyectos cerraron")} en ${c.mes}: ${joinEs(pieces)}.${disc}`;
}

function openIntroText(c: Ctx): string {
  const n = c.r.pending.length;
  if (n === 0) return `No hay proyectos abiertos al ${c.cut}.`;
  let t = `${numCap(n)} ${plural(n, "proyecto sigue abierto", "proyectos siguen abiertos")}`;
  t +=
    c.overdue.length > 0
      ? `; ${c.overdue.length === 1 ? "uno ya superó" : `${numWord(c.overdue.length)} ya superaron`} su fecha de entrega.`
      : "; ninguno ha superado su fecha de entrega.";
  const withoutOpen = c.r.byCountry.filter((x) => x.open === 0).map((x) => x.country);
  if (withoutOpen.length) {
    t += ` ${joinEs(withoutOpen)} no ${plural(withoutOpen.length, "tiene", "tienen")} proyectos abiertos.`;
  }
  return t;
}

function indicatorRows(c: Ctx): string[][] {
  const s = c.r.summary;
  const META = "Sin meta";
  const GOAL = `≥ ${GOAL_PCT}%`;
  const open = s.pending;
  const p = c.prev;
  const pctFmt = (v: number) => `${v}%`;
  const numFmt = (v: number) => String(v);
  const mc = c.r.monthClosure;
  const ot = onTimePct(c);
  const otPrev = p ? onTimePct(p) : null;
  const withDate = c.onTime.length + c.late.length;
  return [
    [
      `Cierre de proyectos programados en ${c.mes}`,
      GOAL,
      mc.planned ? `${mc.plannedClosed} de ${mc.planned} (${mc.pct}%)` : "Sin programados",
      prevCell(c, mc.pct, p?.r.monthClosure.pct ?? null, pctFmt, " pts"),
      goalState(mc.pct),
      mc.planned
        ? `Programados: entrega en ${c.mes}.${
            mc.plannedNotClosed.length ? ` Sin cerrar: ${codes(mc.plannedNotClosed)}.` : ` Todos cerraron en el ${c.periodo}.`
          }${mc.closedUnplanned ? ` Además cerraron ${mc.closedUnplanned} de otros meses.` : ""}`
        : "",
    ],
    [
      `Cierres de ${c.mes} en fecha`,
      GOAL,
      withDate ? `${c.onTime.length} de ${withDate} (${ot}%)` : "Sin cierres con fecha",
      prevCell(c, ot, otPrev, pctFmt, " pts"),
      goalState(ot),
      c.late.length
        ? `${c.late.length} ${plural(c.late.length, "cerró", "cerraron")} con ${rangeA(c.late.map((x) => x.daysLate ?? 0))} días de retraso.`
        : withDate
          ? "Sin cierres con retraso."
          : "",
    ],
    [
      `Proyectos finalizados en ${c.mes}`,
      META,
      String(s.finished),
      prevCell(c, s.finished, p ? p.r.summary.finished : null, numFmt),
      "—",
      `El portafolio lleva ${s.finishedTotal} de ${s.total} (${pct(s.finishedTotal, s.total)}) finalizados.`,
    ],
    [
      "Proyectos abiertos vencidos",
      META,
      `${c.overdue.length} de ${open} (${pct(c.overdue.length, open)})`,
      "No aplica",
      c.overdue.length ? "En riesgo" : "Cumple",
      c.overdue.length ? `Atraso de ${rangeA(c.overdue.map((x) => x.daysLate ?? 0))} días.` : "",
    ],
    [
      "Proyectos en estatus rojo",
      META,
      `${c.red.length} de ${open} (${pct(c.red.length, open)})`,
      "No aplica",
      c.red.length ? "No cumple" : "Cumple",
      c.red.length ? `${codes(c.red)}.` : "",
    ],
    [
      "Abiertos sin fecha de entrega",
      META,
      `${c.noDue.length} de ${open} (${pct(c.noDue.length, open)})`,
      "No aplica",
      c.noDue.length ? "En riesgo" : "Cumple",
      c.noDue.length ? `${codes(c.noDue)}.` : "",
    ],
    [
      "Estatus sin actualizar (más de 30 días)",
      META,
      `${c.stale.length} de ${open} (${pct(c.stale.length, open)})`,
      "No aplica",
      c.stale.length ? "En riesgo" : "Cumple",
      c.overdueGreen.length
        ? `${c.overdueGreen.length} ${plural(c.overdueGreen.length, "vencido sigue", "vencidos siguen")} en verde.`
        : "",
    ],
  ];
}

function findingRows(c: Ctx): string[][] {
  // [hallazgo, impacto, responsable, evidencia]
  const out: [string, string, string, string][] = [];
  const n = c.r.finished.length;
  const owners = (ps: ReportProject[]) => {
    const o = Array.from(new Set(ps.map((p) => p.owner).filter(Boolean) as string[]));
    return o.length && o.length <= 3 ? joinEs(o) : "Responsables de proyecto";
  };
  if (c.overdue.length) {
    const worst = c.overdue.slice(0, 2);
    out.push([
      `${c.overdue.length} de los ${c.r.pending.length} proyectos abiertos ya ${plural(c.overdue.length, "superó", "superaron")} su fecha de entrega; ${
        worst.length === 1 ? "el mayor atraso es" : "los mayores atrasos son"
      } ${joinEs(worst.map((p) => `${projectCode(p.name)} (${p.daysLate} días)`))}.`,
      "Alto",
      owners(c.overdue),
      "Anexo D",
    ]);
  }
  for (const p of c.red) {
    out.push([
      `${projectCode(p.name)} (${projectTitle(p.name)}) está en rojo${p.dueOn ? "" : ", sin fecha de entrega"}${
        p.statusDate ? ` y sin actualización desde el ${dm(p.statusDate)}` : ""
      }.`,
      "Alto",
      p.owner ?? "Responsable del proyecto",
      "Anexo D",
    ]);
  }
  const mc = c.r.monthClosure;
  if (mc.pct != null && mc.pct < GOAL_PCT) {
    out.push([
      `El cierre de proyectos programados (${mc.pct}%) está por debajo de la meta del ${GOAL_PCT}%: ${mc.plannedNotClosed.length} ${plural(mc.plannedNotClosed.length, "proyecto programado no cerró", "proyectos programados no cerraron")} en el ${c.periodo}.`,
      mc.pct < 50 ? "Alto" : "Medio",
      "PMO",
      "Tabla 1",
    ]);
  }
  if (c.late.length) {
    let t = `${c.late.length} de los ${n} cierres de ${c.mes} ${plural(c.late.length, "salió", "salieron")} con retraso (${rangeA(c.late.map((p) => p.daysLate ?? 0))} días).`;
    const top = c.r.byCountry.reduce((a, b) => (b.finishedInMonth > a.finishedInMonth ? b : a));
    if (n >= 3 && top.finishedInMonth * 2 >= n) t += ` ${top.country} concentra ${top.finishedInMonth} cierres.`;
    out.push([t, "Medio", owners(c.late), "Anexo C"]);
  }
  // Calidad de los datos de Asana: es un riesgo de gestión, no solo una nota.
  if (c.overdueGreen.length || c.stale.length) {
    const bits: string[] = [];
    if (c.overdueGreen.length) {
      bits.push(`${c.overdueGreen.length} ${plural(c.overdueGreen.length, "proyecto vencido sigue", "proyectos vencidos siguen")} en estatus verde`);
    }
    if (c.stale.length) {
      bits.push(`${c.stale.length} ${plural(c.stale.length, "proyecto abierto no actualiza", "proyectos abiertos no actualizan")} su estatus hace más de 30 días`);
    }
    out.push([
      `Calidad de la información: ${joinEs(bits)}; el estatus de Asana no refleja la situación real y la alerta temprana falla.`,
      "Alto",
      "Responsables de proyecto; seguimiento: PMO",
      "Tabla 1, Anexo D",
    ]);
  }
  if (c.noDue.length) {
    out.push([
      `${c.noDue.length} ${plural(c.noDue.length, "proyecto abierto no tiene", "proyectos abiertos no tienen")} fecha de entrega (${codes(c.noDue)}): no se puede medir su cumplimiento.`,
      "Medio",
      owners(c.noDue),
      "Anexo D",
    ]);
  }
  if (c.r.bulkClosures.length) {
    const total = c.r.bulkClosures.reduce((a, b) => a + b.count, 0);
    out.push([
      `Calidad de la información: ${total} proyectos se cerraron en bloque (${joinEs(c.r.bulkClosures.map((b) => dmy(b.date)))}); su fecha de cierre puede no ser la de terminación real y distorsiona los indicadores del ${c.periodo}.`,
      "Medio",
      "PMO",
      "Anexo A",
    ]);
  }
  if (c.r.discarded.length) {
    const d = c.r.discarded.length;
    out.push([
      `${plural(d, "Se descartó 1 proyecto", `Se descartaron ${d} proyectos`)} en ${c.mes} (${joinEs(
        c.r.discarded.map((p) => `${projectCode(p.name)}, ${p.country}`)
      )}); no se cuenta${plural(d, "", "n")} como finalizado${plural(d, "", "s")}.`,
      "Bajo",
      "Propietario del portafolio",
      "Anexo B",
    ]);
  }
  if (out.length === 0) {
    out.push(["No se identificaron desviaciones relevantes en el periodo.", "Bajo", "PMO", "Tabla 1"]);
  }
  return out.map((f, i) => [`R${i + 1}`, ...f]);
}

function conclusionItems(c: Ctx): string[] {
  const s = c.r.summary;
  const items: string[] = [];
  items.push(
    `${cap(c.mes)} cerró con ${s.finished} ${plural(s.finished, "proyecto finalizado", "proyectos finalizados")} y el portafolio lleva ${s.finishedTotal} de ${s.total} (${pct(s.finishedTotal, s.total)}) concluidos.`
  );
  if (s.finished || c.overdue.length) {
    const bits: string[] = [];
    if (s.finished) bits.push(`${c.onTime.length} de ${s.finished} cierres de ${c.mes} fueron en tiempo`);
    if (c.overdue.length) bits.push(`${c.overdue.length} de ${s.pending} proyectos abiertos están vencidos`);
    const weak = c.late.length > 0 || c.overdue.length > 0;
    items.push(
      weak
        ? `El cumplimiento de fechas es la principal debilidad: ${joinEs(bits)}.`
        : `El cumplimiento de fechas es adecuado: ${joinEs(bits)}.`
    );
  }
  if (c.overdueGreen.length) {
    items.push(
      `El estatus de Asana subestima el riesgo: ${c.overdueGreen.length} ${plural(c.overdueGreen.length, "proyecto vencido sigue", "proyectos vencidos siguen")} en verde${
        c.stale.length ? ` y ${c.stale.length} abiertos no se actualizan hace más de 30 días` : ""
      }.`
    );
  }
  if (c.red.length === 1) {
    const p = c.red[0];
    items.push(
      `${projectCode(p.name)} (${projectTitle(p.name)}) es el proyecto de mayor riesgo: en rojo${p.dueOn ? "" : " y sin fecha de entrega"}.`
    );
  } else if (c.red.length > 1) {
    items.push(`${c.red.length} proyectos están en rojo: ${codes(c.red)}.`);
  }
  if (s.discarded > 0) {
    items.push(
      `${plural(s.discarded, "Se descartó 1 proyecto", `Se descartaron ${s.discarded} proyectos`)} en ${c.mes} (${codes(c.r.discarded)}); el portafolio suma ${s.discardedTotal} ${plural(s.discardedTotal, "descartado", "descartados")}.`
    );
  }
  if (s.pending > 0) {
    const top = [...c.r.byCountry].filter((x) => x.open > 0).sort((a, b) => b.open - a.open).slice(0, 3);
    const k = top.reduce((a, b) => a + b.open, 0);
    items.push(
      top.length === 1
        ? `${top[0].country} concentra todo el trabajo pendiente (${k} ${plural(k, "proyecto", "proyectos")}).`
        : `${joinEs(top.map((x) => x.country))} concentran el trabajo pendiente: ${k} de los ${s.pending} proyectos abiertos.`
    );
  }
  return items;
}

function actionRows(c: Ctx): string[][] {
  const out: [string, string, string, string][] = [];
  if (c.overdue.length) {
    const first = c.overdue.slice(0, 2).map((p) => `${projectCode(p.name)} (${p.country})`);
    out.push([
      `Replanificar ${plural(c.overdue.length, "el proyecto vencido", `los ${c.overdue.length} proyectos vencidos`)} (${codes(c.overdue)})${
        c.overdue.length > 1 ? `, empezando por ${joinEs(first)}` : ""
      }.`,
      "Responsable de cada proyecto",
      "Por definir",
      "Alta",
    ]);
  }
  for (const p of c.red) {
    out.push([
      `Atender ${projectCode(p.name)}: definir fecha, seguimiento y plan de mitigación.`,
      p.owner ?? "Responsable del proyecto",
      "Por definir",
      "Alta",
    ]);
  }
  if (c.noDue.length) {
    const owners = Array.from(new Set(c.noDue.map((p) => p.owner).filter(Boolean) as string[]));
    out.push([
      `Asignar fecha de entrega a ${codes(c.noDue)}.`,
      owners.length ? joinEs(owners) : "Responsable de cada proyecto",
      "Por definir",
      "Media",
    ]);
  }
  if (c.overdueGreen.length || c.stale.length) {
    out.push([
      "Actualizar estatus: pasar a amarillo o rojo los vencidos y refrescar los proyectos sin reporte en los últimos 30 días.",
      "Responsable de cada proyecto",
      "Por definir",
      "Media",
    ]);
  }
  if (c.upcoming.length) {
    const owners = Array.from(new Set(c.upcoming.map((p) => p.owner).filter(Boolean) as string[]));
    out.push([
      `Dar seguimiento a los proyectos que vencen en los próximos 14 días: ${joinEs(
        c.upcoming.map((p) => `${projectCode(p.name)} (vence el ${dm(p.dueOn!)})`)
      )}.`,
      owners.length ? joinEs(owners) : "Responsable de cada proyecto",
      "Por definir",
      "Media",
    ]);
  }
  if (out.length === 0) {
    out.push(["Mantener el seguimiento mensual del portafolio.", c.owner, "Por definir", "Baja"]);
  }
  return out.map((a, i) => [String(i + 1), ...a]);
}

function decisionText(c: Ctx): string {
  if (!c.overdue.length && !c.red.length) {
    return "Sin decisiones pendientes: el portafolio no tiene proyectos vencidos ni en rojo en este corte.";
  }
  const who: string[] = [];
  if (c.overdue.length) {
    who.push(plural(c.overdue.length, "del proyecto vencido", `de los ${c.overdue.length} proyectos vencidos`));
  }
  if (c.red.length) {
    who.push(
      `${plural(c.red.length, "del proyecto", "de los proyectos")} en rojo (${codes(c.red)})`
    );
  }
  return `Confirmar las nuevas fechas de entrega y los responsables ${who.join(" y ")} en la próxima revisión del portafolio; fecha de la revisión por definir.`;
}

// ── Ensamblado ───────────────────────────────────────────────────────────────

function checkTemplate(els: string[]) {
  for (const [key, [idx, expected]] of Object.entries(TEMPLATE_MAP)) {
    const el = els[idx];
    if (!el || (expected && !plainText(el).includes(expected))) {
      throw new Error(`La plantilla del informe cambió (sección "${key}"); revisa TEMPLATE_MAP.`);
    }
  }
}

/** Construye el document.xml con el contenido del informe. */
export function buildDocumentXml(templateXml: string, r: PortfolioReport, opts: InformeOptions = {}): string {
  const bodyStart = templateXml.indexOf("<w:body>") + "<w:body>".length;
  const bodyEnd = templateXml.indexOf("</w:body>");
  const els = splitTopLevel(templateXml.slice(bodyStart, bodyEnd));
  checkTemplate(els);

  const c = context(r, opts);
  const s = r.summary;
  const M = TEMPLATE_MAP;
  const set = (key: keyof typeof M, fn: (el: string) => string) => {
    const idx = M[key][0];
    els[idx] = fn(els[idx]);
  };
  const portfolioUrl = r.portfolioGid
    ? `https://app.asana.com/0/portfolio/${r.portfolioGid}/list`
    : "Asana";
  const sourceLine = `Fuente: Asana, portafolio ${r.portfolioName}, corte al ${c.cut}.`;
  const [y, m] = r.month.split("-");
  const [y2, m2] = (r.monthTo || r.month).split("-");
  const lastDay = new Date(Date.UTC(Number(y2), Number(m2), 0)).getUTCDate();

  // Portada
  set("coverTitle", (e) => setTexts(e, [`Informe ejecutivo – Portafolio ${r.portfolioName}`]));
  set("coverSubtitle", (e) =>
    setTexts(e, [`Estado del portafolio, indicadores y riesgos · ${c.mesAnio} (corte ${c.cut})`])
  );
  set("coverTable", (e) =>
    editRows(e, {
      0: [null, "Ejecutivo"],
      1: [null, `Portafolio ${r.portfolioName} (Asana)`],
      2: [null, "Dirección PMO y alta gerencia"],
      3: [null, `01/${m}/${y} al ${lastDay}/${m2}/${y2}`],
      4: [null, `${c.elaboro}, con el Gestor de proyectos Data Express`],
      5: [null, c.cut],
      6: [null, "00"],
      7: [null, "Interna"],
    })
  );
  set("reportNo", (e) => setTexts(e, [`Informe No.: ${c.code}-${m2}`]));
  const elaboroIsOwner = !!r.portfolioOwner && c.elaboro === r.portfolioOwner;
  set("signatures", (e) =>
    editRows(e, {
      1: [null, c.elaboro, "", ""],
      2: [null, elaboroIsOwner ? "Propietario del portafolio" : "Gestión de proyectos (PMO)", "PMO", "Director PMO"],
      4: [null, c.cut, "", ""],
    })
  );
  set("distribution", (e) =>
    regenTable(e, [
      ["Director PMO", "Dirección PMO, Data Express Latinoamérica", "Archivo Word / PDF"],
      ["Alta gerencia", "Data Express Latinoamérica", "Archivo Word / PDF"],
      [c.owner, `Propietario del portafolio ${r.portfolioName}`, "Archivo Word"],
    ])
  );

  // Resumen ejecutivo: mensaje principal, indicadores con meta y tendencia.
  set("summary", (e) => setTexts(e, [headlineText(c)]));
  const mc = r.monthClosure;
  const ot = onTimePct(c);
  const pf = c.prev ? c.prev.r.summary.finished : null;
  set("kpis", (e) =>
    setTexts(e, [
      mc.pct == null ? "—" : `${mc.pct}%`,
      `Cierre de programados (meta ${GOAL_PCT}%)`,
      ot == null ? "—" : `${ot}%`,
      `Cierres en fecha (meta ${GOAL_PCT}%)`,
      String(s.finished),
      pf == null ? `Finalizados en ${c.mes}` : `Finalizados (${trend(s.finished, pf) || "="} vs ${c.prevMes})`,
      String(c.overdue.length),
      `Abiertos vencidos de ${s.pending}`,
    ])
  );

  // Anexo A: alcance y metodología.
  set("intro", (e) => setTexts(e, [introText(c)]));
  set("objective", (e) =>
    setTexts(e, [
      "Objetivo.",
      ` Informar a la dirección el estado del portafolio en ${c.mesDe}: cumplimiento de cierres frente a la meta, proyectos finalizados y pendientes, riesgos y decisiones requeridas.`,
    ])
  );
  const subs = r.subportfolios || r.byCountry.length;
  set("scope", (e) =>
    setTexts(e, [
      "Alcance.",
      ` Los ${s.total} proyectos de ${subs === 1 ? "el sub-portafolio" : `los ${subs} sub-portafolios`} de ${r.portfolioName} en Asana, con corte al ${c.cut}. El periodo reportado es ${c.mesDe}, según la fecha de cierre registrada en Asana${c.prev ? `; se compara con ${c.prevMes}` : ""}.`,
    ])
  );
  set("methodology", (e) =>
    regenTable(e, [
      [
        `Asana: portafolio ${r.portfolioName}`,
        `Estado, fechas de entrega y cierre, responsable y país de los ${s.total} proyectos (${subs} sub-portafolios).`,
        r.portfolioOwner ? `${r.portfolioOwner} (propietario)` : "Propietario del portafolio",
        c.cut,
      ],
      [
        "Asana: estatus de proyecto",
        "Color y fecha del último estatus publicado en cada proyecto.",
        "Responsable de cada proyecto",
        c.cut,
      ],
    ])
  );
  set("limitations", (e) => setTexts(e, ["Limitaciones.", limitationsText(c)]));

  // Anexo B: proyectos por país.
  set("countryIntro", (e) =>
    setTexts(e, [`Distribución de los ${s.total} proyectos por país o región según su estado al ${c.cut}.`])
  );
  set("countryTable", (e) =>
    regenTable(
      insertColumn(e, 6, COUNTRY_TABLE_WIDTHS),
      r.byCountry.map((x) => [
        x.country,
        String(x.total),
        String(x.finishedInMonth),
        String(x.finishedOther),
        String(x.open),
        String(x.overdue),
        String(x.discarded),
      ]),
      {
        header: [null, null, `Finalizados en ${c.mes}`, `Finalizados fuera de ${c.mes}`, null, null, "Descartados"],
        total: [
          "Total",
          String(s.total),
          String(s.finished),
          String(s.finishedTotal - s.finished),
          String(s.pending),
          String(c.overdue.length),
          String(s.discardedTotal),
        ],
      }
    )
  );
  set("countrySource", (e) => setTexts(e, [sourceLine]));

  // Anexo C: finalizados.
  set("finishedHeading", (e) => setTexts(e, [`Anexo C. Proyectos finalizados en ${c.mesAnio}`]));
  set("finishedIntro", (e) => setTexts(e, [finishedIntroText(c)]));
  set("finishedCaption", (e) => setTexts(e, ["Tabla 3.", ` Proyectos finalizados en ${c.mes}, por país`]));
  set("finishedTable", (e) =>
    regenTable(
      setColumnWidths(e, FINISHED_TABLE_WIDTHS),
      c.finishedByCountry.length
        ? c.finishedByCountry.map((p) => [
            p.country,
            p.name,
            p.owner ?? "—",
            p.dueOn ? dmy(p.dueOn) : "Sin fecha",
            dmy(p.completedOn),
            deviation(p),
          ])
        : [["—", `No se finalizaron proyectos en ${c.mesDe}.`, "", "", "", ""]],
      { header: [null, null, null, "Compromiso", null, null] }
    )
  );
  set("finishedSource", (e) => setTexts(e, [sourceLine]));

  // Anexo D: abiertos.
  set("openIntro", (e) => setTexts(e, [openIntroText(c)]));
  set("openCaption", (e) => setTexts(e, ["Tabla 4.", ` Proyectos abiertos al ${c.cut}, por país`]));
  set("openTable", (e) =>
    regenTable(
      insertColumn(insertColumn(e, 5, OPEN_TABLE_WIDTHS), 4, OPEN_TABLE_WIDTHS_PCT),
      c.openByCountry.length
        ? c.openByCountry.map((p) => [
            p.country,
            p.name,
            p.owner ?? "—",
            p.dueOn ? dmy(p.dueOn) : "Sin fecha",
            p.pct == null ? "—" : `${p.pct}%`,
            statusCell(p),
            p.statusDate ? dmy(p.statusDate) : "Sin estatus",
            situation(p),
          ])
        : [["—", "No hay proyectos abiertos.", "", "", "", "", "", ""]],
      {
        header: [null, null, null, null, "Avance", "Estatus Asana", "Último estatus", null],
        styles: c.openByCountry.map((p) => [null, null, null, null, null, statusStyle(p.status), null, null]),
      }
    )
  );
  set("openSource", (e) =>
    setTexts(e, [
      `${sourceLine} Estatus Asana: estado del proyecto con su color (verde = en curso, amarillo = en riesgo, rojo = fuera de curso, azul = en pausa). Último estatus: fecha del último reporte de estado. Avance: tareas completadas sobre el total.`,
    ])
  );

  // Indicadores (Tabla 1): meta, resultado, periodo anterior y estado.
  set("indicators", (e) =>
    regenTable(insertColumn(e, 3, INDICATOR_TABLE_WIDTHS), indicatorRows(c), {
      header: [null, null, null, c.prev ? `Anterior (${c.prevMes})` : "Periodo anterior", null, null],
      styles: indicatorRows(c).map((row) => [null, null, null, null, stateStyle(row[4]), null]),
    })
  );
  set("indicatorsSource", (e) =>
    setTexts(e, [
      `Fuente: cálculo propio con datos de Asana, corte al ${c.cut}. Meta institucional: ${GOAL_PCT}% de cumplimiento en cierres. Estado: Cumple (≥ ${GOAL_PCT}%), En riesgo (50–${GOAL_PCT - 1}%), No cumple (< 50%). Los indicadores de proyectos abiertos son una foto al corte y no tienen comparativo histórico.`,
    ])
  );

  set("findings", (e) =>
    regenTable(insertColumn(e, 3, FINDINGS_TABLE_WIDTHS), findingRows(c), {
      header: [null, "Riesgo / hallazgo", null, "Responsable", null],
    })
  );
  set("actions", (e) => regenTable(e, actionRows(c)));
  set("decision", (e) => setTexts(e, ["Decisión solicitada", decisionText(c)]));

  set("annexes", (e) =>
    regenTable(e, [
      ["A", "Alcance, metodología y limitaciones de la información", "Este documento, Anexo A"],
      ["B", "Proyectos por país y estado; participación de cada país", "Este documento, Anexo B"],
      ["C", `Proyectos finalizados en ${c.mes}`, "Este documento, Anexo C"],
      ["D", "Proyectos sin finalizar y gráfica por país", "Este documento, Anexo D"],
      [
        "E",
        `Portafolio ${r.portfolioName} en Asana (${s.total} proyectos, ${subs} sub-portafolios por país)`,
        portfolioUrl,
      ],
      [
        "F",
        "Informe en Excel (hojas Resumen, Finalizados, Pendientes y Descartados)",
        `Gestor de proyectos Data Express → ${opts.section || "Informe de portafolio"} → Descargar Excel`,
      ],
    ])
  );
  set("ref1", (e) => setTexts(e, [`Portafolio ${r.portfolioName}, Asana, consultado el ${c.cut}.`]));
  set("changes", (e) => editRows(e, { 1: ["00", c.cut, "Emisión inicial", c.elaboro] }));

  // ── Estructura ejecutiva: cuerpo corto (resumen, resultados, riesgos,
  // conclusiones) y el detalle en anexos.
  const T = [...els];
  const H1 = (t: string) => setTexts(T[29], [t]);
  const H2 = (t: string) => setTexts(T[45], [t]);
  const P = (t: string) => setTexts(T[46], [t]);
  const CAP = (n: string, t: string) => setTexts(T[M.openCaption[0]], [n, t]);
  const SRC = (t: string) => setTexts(T[M.countrySource[0]], [t]);
  const BUL = (t: string) => setTexts(T[67], [t]);
  const GAP = T[33];

  const health = portfolioHealth(c);
  const semaforo = richParagraph(T[46], [
    { text: "Estado general del portafolio: " , bold: true },
    { text: `● ${health.level}`, bold: true, color: health.color },
    { text: health.reasons.length ? ` — ${health.reasons.join("; ")}.` : "." },
  ]);

  const toc = ["Resumen ejecutivo", "Resultados del periodo", "Riesgos y hallazgos", "Conclusiones y recomendaciones", "Anexos", "Referencias", "Control de cambios"];
  const tocEls = toc.map((t, i) => setTexts(T[17], [`${i + 1}. ${t}`]));

  const chartData = openByCountryChart(r);
  const countries = countryTotalsChart(r);
  const barEl = countries.length
    ? chartParagraph(CHART_COUNTRY_BAR.relId, {
        widthIn: 6.2,
        heightIn: chartHeightInches(countries.length) + 0.45,
        docPrId: 9002,
        name: "Gráfica 1",
        descr: `Proyectos por país: ${countries.map((d) => `${d.country} ${d.total}`).join(", ")}`,
      })
    : null;
  const pieEl = countries.length
    ? chartParagraph(CHART_COUNTRY_PIE.relId, {
        widthIn: 6.2,
        heightIn: 3.3,
        docPrId: 9003,
        name: "Gráfica 2",
        descr: `Participación por país: ${countries.map((d) => `${d.country} ${pct(d.total, s.total)}`).join(", ")}`,
      })
    : null;
  const openChartEl = chartData.length
    ? chartParagraph(CHART_REL_ID, {
        widthIn: 6.2,
        heightIn: chartHeightInches(chartData.length),
        docPrId: 9001,
        name: "Gráfica 3",
        descr: `Proyectos no finalizados por país: ${chartData.map((d) => `${d.label} ${d.value}`).join(", ")}`,
      })
    : null;
  const topCountries = countries.slice(0, 3);
  const countryMsg = countries.length
    ? `${joinEs(topCountries.map((x) => `${x.country} (${x.total})`))} ${plural(topCountries.length, "concentra", "concentran")} ${pct(
        topCountries.reduce((a, b) => a + b.total, 0),
        s.total
      )} de los ${s.total} proyectos del portafolio. El detalle por país está en el Anexo B.`
    : "El portafolio no tiene proyectos.";

  const out: string[] = [
    ...T.slice(0, 17), // portada, firmas, distribución y título "Contenido"
    ...tocEls,
    T[28], // salto de página

    H1("1. RESUMEN EJECUTIVO"),
    semaforo,
    T[M.summary[0]],
    T[31], // "Indicadores clave"
    T[M.kpis[0]],
    GAP,
    H2("Principales riesgos"),
    ...topRisks(c).map(BUL),
    GAP,
    T[M.decision[0]],
    GAP,

    H1("2. RESULTADOS DEL PERIODO"),
    H2("2.1 Indicadores frente a la meta"),
    setTexts(T[61], ["Tabla 1.", " Indicadores del portafolio"]),
    T[M.indicators[0]],
    T[M.indicatorsSource[0]],
    H2("2.2 Proyectos por país"),
    P(countryMsg),
    ...(barEl
      ? [
          CAP("Gráfica 1.", ` Proyectos por país y estado al ${c.cut}`),
          barEl,
          SRC(`${sourceLine} Todos los proyectos del portafolio: finalizados, abiertos y descartados.`),
        ]
      : []),

    H1("3. RIESGOS Y HALLAZGOS"),
    P("Riesgos y hallazgos del periodo, de mayor a menor impacto, con el responsable de atenderlos."),
    T[M.findings[0]],
    GAP,

    H1("4. CONCLUSIONES Y RECOMENDACIONES"),
    ...conclusionItems(c).map(BUL),
    H2("Plan de acción"),
    T[M.actions[0]],
    GAP,

    T[28], // los anexos empiezan en página nueva
    H1("5. ANEXOS"),
    T[M.annexes[0]],
    H2("Anexo A. Alcance, metodología y limitaciones"),
    T[M.intro[0]],
    T[M.objective[0]],
    T[M.scope[0]],
    T[39], // fuera de alcance
    T[M.methodology[0]],
    T[42],
    T[M.limitations[0]],
    H2("Anexo B. Proyectos por país"),
    T[M.countryIntro[0]],
    setTexts(T[47], ["Tabla 2.", " Proyectos por país y estado"]),
    T[M.countryTable[0]],
    T[M.countrySource[0]],
    ...(pieEl
      ? [
          CAP("Gráfica 2.", ` Participación de cada país en el portafolio (${s.total} ${plural(s.total, "proyecto", "proyectos")})`),
          pieEl,
          SRC(sourceLine),
        ]
      : []),
    T[M.finishedHeading[0]],
    T[M.finishedIntro[0]],
    T[M.finishedCaption[0]],
    T[M.finishedTable[0]],
    T[M.finishedSource[0]],
    H2("Anexo D. Proyectos sin finalizar"),
    T[M.openIntro[0]],
    T[M.openCaption[0]],
    T[M.openTable[0]],
    T[M.openSource[0]],
    ...(openChartEl
      ? [
          CAP("Gráfica 3.", ` Proyectos no finalizados por país al ${c.cut}`),
          openChartEl,
          SRC(`${sourceLine} Proyectos abiertos (sin finalizar ni descartar), con y sin fecha de entrega.`),
        ]
      : []),

    setTexts(T[79], ["6. REFERENCIAS"]),
    T[80],
    T[81],
    setTexts(T[82], ["7. CONTROL DE CAMBIOS"]),
    T[83],
    ...T.slice(84),
  ];
  els.splice(0, els.length, ...out);

  paginateContents(els);

  return templateXml.slice(0, bodyStart) + els.join("") + templateXml.slice(bodyEnd);
}

/** Ancho útil de la página (twips): carta 12240 − márgenes 1080 + 1080. */
const CONTENTS_TAB_POS = 10080;
/** Alto útil de la página (twips): 15840 − márgenes 1900 + 1000. */
const PAGE_BODY_HEIGHT = 12940;

function attr(xml: string, re: RegExp, def: number): number {
  const m = xml.match(re);
  return m ? Number(m[1]) : def;
}

/** Alto aproximado (twips) de un párrafo de texto con el ancho dado. */
function paragraphHeight(p: string, width: number): number {
  const sz = attr(p, /<w:sz w:val="(\d+)"/, 20) / 2; // puntos
  const before = attr(p, /<w:spacing[^>]*w:before="(\d+)"/, 0);
  const after = attr(p, /<w:spacing[^>]*w:after="(\d+)"/, 120);
  const line = attr(p, /<w:spacing[^>]*w:line="(\d+)"/, 259) / 240;
  const indent = attr(p, /<w:ind[^>]*w:left="(\d+)"/, 0);
  const extent = p.match(/<wp:extent cx="\d+" cy="(\d+)"/);
  if (extent) return Math.round(Number(extent[1]) / 635) + before + after;
  const chars = plainText(p).length;
  // Arial: ~0.5 em de ancho promedio por carácter.
  const perLine = Math.max(10, Math.floor((width - indent) / (sz * 20 * 0.5)));
  const lines = Math.max(1, Math.ceil(chars / perLine));
  return Math.round(lines * sz * 20 * 1.2 * line) + before + after;
}

/** Alto aproximado (twips) de una tabla. */
function tableHeight(t: string): number {
  let h = 0;
  for (const row of t.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) ?? []) {
    let rowH = 0;
    for (const cell of row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []) {
      const w = attr(cell, /<w:tcW[^>]*w:w="(\d+)"/, 1400);
      const mar = 220;
      let cellH = 320;
      for (const p of cell.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []) cellH += paragraphHeight(p, w - mar);
      rowH = Math.max(rowH, cellH);
    }
    h += rowH;
  }
  return h;
}

/**
 * Página estimada de cada elemento (empieza en 1). Solo sirve como valor
 * inicial del Contenido: Word recalcula los números reales al abrir.
 */
export function estimatePages(els: string[]): number[] {
  let page = 1;
  let used = 0;
  return els.map((e) => {
    const isTable = e.startsWith("<w:tbl");
    const h = isTable ? tableHeight(e) : paragraphHeight(e, CONTENTS_TAB_POS);
    if (!isTable && used > 0 && used + h > PAGE_BODY_HEIGHT) {
      page++;
      used = 0;
    }
    const at = page;
    used += h;
    while (used > PAGE_BODY_HEIGHT) {
      page++;
      used -= PAGE_BODY_HEIGHT;
    }
    if (!isTable && /<w:br w:type="page"\/>/.test(e)) {
      page++;
      used = 0;
    }
    return at;
  });
}

/**
 * Pagina la sección "Contenido" como una tabla de contenido real de Word
 * (campo TOC con los títulos de nivel 1). Cada entrada es un enlace a su
 * sección, con puntos guía y el número de página (PAGEREF a un marcador en el
 * título). Word reconstruye la tabla con las páginas correctas al abrir el
 * archivo (settings.xml lleva updateFields) y LibreOffice la dibuja con las
 * páginas calculadas.
 *
 * Nota: no se usan PAGEREF sueltos marcados como "dirty": Word los actualiza
 * antes de paginar el documento y todos quedan en la página 1.
 */
export function paginateContents(els: string[]): number {
  const tocAt = els.findIndex((e) => plainText(e).trim() === "Contenido");
  if (tocAt < 0) return 0;

  // Títulos de sección (Heading1 "N. TÍTULO") → marcador por número.
  const anchors = new Map<string, string>();
  const headingAt = new Map<string, number>();
  els.forEach((e, i) => {
    if (i <= tocAt || !e.includes('w:val="Heading1"')) return;
    const num = plainText(e).trim().match(/^(\d+)\.\s/)?.[1];
    if (!num || anchors.has(num)) return;
    const name = `_TocDX${num}`;
    anchors.set(num, name);
    headingAt.set(num, i);
    const id = 8000 + Number(num);
    els[i] = e.replace(
      /(<w:p(?:\s[^>]*)?>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?)([\s\S]*)(<\/w:p>)$/,
      `$1<w:bookmarkStart w:id="${id}" w:name="${name}"/>$2<w:bookmarkEnd w:id="${id}"/>$3`
    );
  });

  const pages = estimatePages(els);
  let done = 0;
  let first = -1;
  let last = -1;
  for (let i = tocAt + 1; i < els.length; i++) {
    const e = els[i];
    const text = plainText(e).trim();
    const num = text.match(/^(\d+)\.\s/)?.[1];
    if (!num || !e.startsWith("<w:p")) break; // fin de la lista
    const anchor = anchors.get(num);
    if (!anchor) continue;
    const rPr = e.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? "";
    const pPrInner = e.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? "";
    const tabs = `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${CONTENTS_TAB_POS}"/></w:tabs>`;
    const pPr = `<w:pPr><w:pStyle w:val="TOC1"/>${tabs}${pPrInner
      .replace(/<w:pStyle [^>]*\/>/, "")
      .replace(/<w:tabs>[\s\S]*?<\/w:tabs>/, "")}</w:pPr>`;
    const run = (inner: string) => `<w:r>${rPr}${inner}</w:r>`;
    els[i] =
      `<w:p>${pPr}<w:hyperlink w:anchor="${anchor}" w:history="1">` +
      run(`<w:t xml:space="preserve">${escapeXml(text)}</w:t>`) +
      run("<w:tab/>") +
      run('<w:fldChar w:fldCharType="begin"/>') +
      run(`<w:instrText xml:space="preserve"> PAGEREF ${anchor} \\h </w:instrText>`) +
      run('<w:fldChar w:fldCharType="separate"/>') +
      run(`<w:t>${pages[headingAt.get(num) ?? i] ?? ""}</w:t>`) +
      run('<w:fldChar w:fldCharType="end"/>') +
      `</w:hyperlink></w:p>`;
    if (first < 0) first = i;
    last = i;
    done++;
  }
  if (done) {
    // Campo TOC alrededor de las entradas: abre en la primera, cierra en la última.
    const tocOpen =
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> TOC \\o "1-1" \\h \\z \\u </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>';
    els[first] = els[first].replace("</w:pPr>", `</w:pPr>${tocOpen}`);
    els[last] = els[last].replace(/<\/w:p>$/, '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>');
  }
  return done;
}

const CHART_REL_ID = "rIdChartNoFinalizados";
const CHART_COUNTRY_BAR = { relId: "rIdChartPaisBarras", part: "word/charts/chart2.xml" };
const CHART_COUNTRY_PIE = { relId: "rIdChartPaisPastel", part: "word/charts/chart3.xml" };

/** Totales por país para las Gráficas 1 y 2, de mayor a menor. */
export function countryTotalsChart(r: PortfolioReport): {
  country: string;
  total: number;
  finished: number;
  open: number;
  discarded: number;
}[] {
  return r.byCountry
    .filter((x) => x.total > 0)
    .map((x) => ({
      country: x.country,
      total: x.total,
      finished: x.finishedInMonth + x.finishedOther,
      open: x.open,
      discarded: x.discarded,
    }))
    .sort((a, b) => b.total - a.total || a.country.localeCompare(b.country, "es"));
}

/** Datos de la Gráfica 3: proyectos abiertos por país (solo países con abiertos). */
export function openByCountryChart(r: PortfolioReport): BarDatum[] {
  return r.byCountry.filter((x) => x.open > 0).map((x) => ({ label: x.country, value: x.open }));
}

/** Agrega una gráfica: su parte, su relación y su tipo de contenido. */
async function addChartPart(zip: JSZip, part: string, relId: string, xml: string) {
  zip.file(part, xml);
  const target = part.replace(/^word\//, "");

  const relsPath = "word/_rels/document.xml.rels";
  const rels = await zip.file(relsPath)!.async("string");
  if (!rels.includes(`Id="${relId}"`)) {
    zip.file(
      relsPath,
      rels.replace(
        "</Relationships>",
        `<Relationship Id="${relId}" Type="${CHART_REL_TYPE}" Target="${target}"/></Relationships>`
      )
    );
  }

  const ctPath = "[Content_Types].xml";
  const ct = await zip.file(ctPath)!.async("string");
  if (!ct.includes(`/${part}"`)) {
    zip.file(
      ctPath,
      ct.replace("</Types>", `<Override PartName="/${part}" ContentType="${CHART_CONTENT_TYPE}"/></Types>`)
    );
  }
}

function patchHeader(xml: string, r: PortfolioReport, c: Ctx): string {
  return xml.replace(/(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g, (all, open: string, text: string, close: string) => {
    let t = text;
    if (t.startsWith("INFORME:")) {
      t = `INFORME: PORTAFOLIO ${r.portfolioName.toUpperCase()} – ${c.mes.toUpperCase()}`;
    } else if (t.startsWith("Fecha de emisión:")) {
      t = `Fecha de emisión: ${c.cut}`;
    } else if (t.startsWith("Código:")) {
      t = `Código: ${c.code}`;
    } else {
      return all;
    }
    return `${open.includes("xml:space") ? open : open.replace("<w:t", '<w:t xml:space="preserve"')}${escapeXml(t)}${close}`;
  });
}

/** Genera el .docx del informe ejecutivo a partir de la plantilla. */
export async function buildInformeEjecutivo(
  r: PortfolioReport,
  opts: InformeOptions = {},
  template?: Buffer
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(template ?? (await readFile(TEMPLATE_PATH)));
  const c = context(r, opts);

  const docPath = "word/document.xml";
  const doc = await zip.file(docPath)!.async("string");
  zip.file(docPath, buildDocumentXml(doc, r, opts));
  const chartData = openByCountryChart(r);
  if (chartData.length) {
    await addChartPart(
      zip,
      "word/charts/chart1.xml",
      CHART_REL_ID,
      buildBarChartXml(chartData, { seriesName: "Proyectos no finalizados", color: "1A6FB4" })
    );
  }
  const countries = countryTotalsChart(r);
  if (countries.length) {
    await addChartPart(
      zip,
      CHART_COUNTRY_BAR.part,
      CHART_COUNTRY_BAR.relId,
      buildStackedBarChartXml(
        countries.map((d) => `${d.country} (${d.total})`),
        [
          { name: "Finalizados", color: "0E6BB5", values: countries.map((d) => d.finished) },
          { name: "Abiertos", color: "1BAF7A", values: countries.map((d) => d.open) },
          { name: "Descartados", color: "9E9E9E", values: countries.map((d) => d.discarded) },
        ]
      )
    );
    await addChartPart(
      zip,
      CHART_COUNTRY_PIE.part,
      CHART_COUNTRY_PIE.relId,
      buildPieChartXml(countries.map((d) => ({ label: d.country, value: d.total })))
    );
  }

  for (const name of Object.keys(zip.files)) {
    if (/^word\/header\d*\.xml$/.test(name)) {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, patchHeader(xml, r, c));
    }
  }

  // Estilo de las entradas del Contenido (Word lo usa al reconstruir la tabla).
  const stylesPath = "word/styles.xml";
  const styles = await zip.file(stylesPath)?.async("string");
  if (styles && !styles.includes('w:styleId="TOC1"')) {
    zip.file(
      stylesPath,
      styles.replace(
        "</w:styles>",
        `<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/>` +
          `<w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${CONTENTS_TAB_POS}"/></w:tabs><w:spacing w:before="0" w:after="30" w:line="276" w:lineRule="auto"/><w:ind w:left="300"/></w:pPr>` +
          `<w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/><w:b w:val="0"/><w:caps w:val="0"/><w:color w:val="2B2B2B"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style></w:styles>`
      )
    );
  }

  // Que Word actualice los campos (números de página del Contenido) al abrir.
  const settingsPath = "word/settings.xml";
  const settings = await zip.file(settingsPath)?.async("string");
  if (settings && !settings.includes("<w:updateFields")) {
    zip.file(
      settingsPath,
      // Orden del esquema: updateFields va antes de <w:compat>.
      settings.includes("<w:compat>")
        ? settings.replace("<w:compat>", '<w:updateFields w:val="true"/><w:compat>')
        : settings.replace("</w:settings>", '<w:updateFields w:val="true"/></w:settings>')
    );
  }

  const core = zip.file("docProps/core.xml");
  if (core) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const xml = (await core.async("string"))
      .replace(/<dc:title>[^<]*<\/dc:title>/, `<dc:title>${escapeXml(`Informe ejecutivo – Portafolio ${r.portfolioName}`)}</dc:title>`)
      .replace(/(<dcterms:created[^>]*>)[^<]*/, `$1${now}`)
      .replace(/(<dcterms:modified[^>]*>)[^<]*/, `$1${now}`);
    zip.file("docProps/core.xml", xml);
  }

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export function informeFilename(r: PortfolioReport): string {
  const period = (r.months ?? 1) > 1 ? `${r.month}_a_${r.monthTo}` : r.month;
  return `Informe_Ejecutivo_${r.portfolioName.replace(/\s*·\s*/g, " ")}_${period}`
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/[^\x20-\xFF]/g, "")
    .replace(/\s+/g, "_");
}
