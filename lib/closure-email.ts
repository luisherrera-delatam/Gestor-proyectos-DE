/**
 * Correo de cierre para proyectos pequeños (Manual de gestión de proyectos,
 * sección 2): el PM informa lo entregado y pide la conformidad del cliente o
 * sponsor. Con la respuesta se marca el proyecto como completado en Asana.
 */

import type { ProjectData } from "./asana";

const REPORT_TIME_ZONE = "America/Mexico_City";

export interface ClosureEmail {
  subject: string;
  body: string;
  /** Avisos para el PM antes de enviarlo (no van en el correo). */
  warnings: string[];
}

export interface ClosureEmailOptions {
  data: ProjectData;
  /** Nombre del contacto del cliente o sponsor (saludo). */
  contacto?: string;
  now?: Date;
}

/** "MX-26-DS-007: ANTICIPOS" → { code: "MX-26-DS-007", title: "ANTICIPOS" }. */
export function splitProjectName(name: string): { code: string | null; title: string } {
  const n = name.trim();
  const i = n.indexOf(":");
  if (i > 0 && i <= 24 && /\d/.test(n.slice(0, i))) {
    const title = n.slice(i + 1).trim();
    if (title) return { code: n.slice(0, i).trim(), title };
  }
  const m = n.match(/^([A-Z]{2,3}-\d{2}-[A-Z]{2}-\d{3})\s+(.+)$/);
  if (m) return { code: m[1], title: m[2].trim() };
  return { code: null, title: n };
}

/** "2026-11-05" (o ISO) → "05/11/2026". */
function dmy(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : null;
}

function today(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return dmy(parts)!;
}

export function buildClosureEmail({ data, contacto, now = new Date() }: ClosureEmailOptions): ClosureEmail {
  const { code, title } = splitProjectName(data.project.name || "Proyecto");
  const ref = code ? `${title} (${code})` : title;
  const pm = data.project.owner?.name?.trim() || "Líder de proyecto";
  const t = data.totals;
  const pending = data.sections.flatMap((s) => s.tasks.filter((x) => !x.completed).map((x) => x.name.trim()));
  const sections = data.sections.filter((s) => s.tasks.length > 0);

  const lines: string[] = [];
  lines.push(`${contacto?.trim() ? `Estimado(a) ${contacto.trim()}` : "Estimado cliente"}:`, "");
  lines.push(
    `Le informamos que concluimos el proyecto «${title}»${code ? ` (${code})` : ""}, a cargo de Data Express Latinoamérica.`,
    ""
  );
  lines.push("Resumen del proyecto:");
  const due = dmy(data.project.due_on);
  if (due) lines.push(`- Fecha de entrega comprometida: ${due}`);
  lines.push(`- Fecha de cierre: ${today(now)}`);
  lines.push(`- Avance: ${t.pct}% (${t.completed} de ${t.tasks} tareas completadas)`);
  lines.push("");
  if (sections.length) {
    lines.push("Entregables:");
    for (const s of sections) {
      const done = s.tasks.filter((x) => x.completed).length;
      lines.push(`- ${s.name}: ${done === s.tasks.length ? "completado" : `${done} de ${s.tasks.length} actividades completadas`}`);
    }
    lines.push("");
  }
  if (pending.length) {
    lines.push(
      `${pending.length === 1 ? "Queda 1 actividad pendiente, que se atenderá" : `Quedan ${pending.length} actividades pendientes, que se atenderán`} según lo acordado:`
    );
    for (const p of pending.slice(0, 5)) lines.push(`- ${p}`);
    if (pending.length > 5) lines.push(`- … y ${pending.length - 5} más`);
    lines.push("");
  }
  lines.push(
    "Le pedimos confirmar su conformidad con lo entregado respondiendo a este correo. Con su respuesta damos por cerrado formalmente el proyecto.",
    "",
    "Si tiene algún comentario u observación, con gusto lo revisamos antes del cierre.",
    "",
    "Saludos cordiales,",
    "",
    pm,
    "Líder de proyecto · Data Express Latinoamérica"
  );

  const warnings: string[] = [];
  if (pending.length) {
    warnings.push(
      `El proyecto tiene ${pending.length} ${pending.length === 1 ? "tarea pendiente" : "tareas pendientes"} en Asana; el correo las menciona. Revisa si corresponde cerrarlo.`
    );
  }
  if (!data.project.owner?.name) warnings.push("El proyecto no tiene responsable en Asana: revisa la firma del correo.");
  if (!contacto?.trim()) warnings.push("Sin contacto del cliente: el saludo es genérico. Puedes escribirlo en «Contacto del cliente».");

  return {
    subject: `Cierre del proyecto ${ref} – solicitud de conformidad`,
    body: lines.join("\n"),
    warnings,
  };
}

/** Enlace mailto: con asunto y cuerpo (CRLF, como piden los clientes de correo). */
export function mailtoHref(email: Pick<ClosureEmail, "subject" | "body">, to = ""): string {
  const enc = (s: string) => encodeURIComponent(s.replace(/\r?\n/g, "\r\n"));
  return `mailto:${encodeURIComponent(to)}?subject=${enc(email.subject)}&body=${enc(email.body)}`;
}
