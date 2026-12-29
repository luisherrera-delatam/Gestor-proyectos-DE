/**
 * Acta de Cierre de Proyecto con el diseño de la plantilla corporativa
 * (FO-PRY-001, lib/templates/acta.docx). Los datos salen de Asana y del
 * formulario del paso 3; lo que el gestor no conoce (contrato, soporte...)
 * queda entre [corchetes] para que el líder lo complete.
 */

import type { AsanaTask, ProjectData, SectionGroup } from "./asana";
import {
  ACTA_W,
  type Cell,
  body,
  bullet,
  cover,
  daysBetween,
  fmtLong,
  fmtShort,
  gridTable,
  heading,
  internalBanner,
  kvTable,
  labeled,
  note,
  pageBreak,
  para,
  renderActa,
  run,
  signaturesTable,
  spacer,
  table,
  taskCellXml,
  todayIso,
} from "./acta-docx";
import { splitProjectName } from "./closure-email";
import { OTHER_COUNTRY, detectCountry } from "./countries";
import { sanitizeFilename } from "./docx-chrome";
import { PROJECT_MANAGER_NAME, PROJECT_MANAGER_ROLE } from "./team-roles";

export { sanitizeFilename };

/** Código del formato (propuesto en la plantilla; confirmar con Gestión de Calidad). */
export const ACTA_CIERRE_FORM_CODE = "FO-PRY-001";

export interface BuildOptions {
  data: ProjectData;
  /** Sponsor del cliente. */
  sponsor: string;
  contactoCliente: string;
  lecciones: string;
  /** Razón social del cliente (opcional). */
  cliente?: string;
  now?: Date;
}

/** Cliente · País para la ficha, con corchetes en lo que falte. */
export function clienteLine(cliente: string, projectName: string): string {
  const pais = detectCountry(projectName);
  return `${cliente || "[Razón social del cliente]"} · ${pais === OTHER_COUNTRY ? "[País]" : pais}`;
}

function flattenSubs(t: AsanaTask, level = 1): { name: string; done: boolean; level: number }[] {
  return (t.subtasks ?? []).flatMap((s) => [
    { name: s.name, done: s.completed, level },
    ...flattenSubs(s, level + 1),
  ]);
}

function entregablesTable(sections: SectionGroup[]): string {
  const widths = [4700, 3500, 1880];
  const rows: Cell[][] = [
    [
      { content: "Entregable / Tarea", kind: "header" },
      { content: "Responsable", kind: "header" },
      { content: "Estado", kind: "header" },
    ],
  ];
  for (const sec of sections) {
    if (sec.tasks.length === 0) continue;
    rows.push([{ content: sec.name, kind: "section", span: 3 }]);
    for (const t of sec.tasks) {
      rows.push([
        { content: taskCellXml(t.name, flattenSubs(t)) },
        { content: t.assignee?.name || "Por asignar" },
        { content: t.completed ? "☒ Completado" : "☐ Pendiente", kind: "status", done: t.completed },
      ]);
    }
  }
  if (rows.length === 1) {
    rows.push([{ content: "No hay tareas registradas en Asana.", span: 3 }]);
  }
  return table(widths, rows, { headerRow: true });
}

function pendientesTable(sections: SectionGroup[]): string {
  const rows: string[][] = [];
  for (const sec of sections) {
    for (const t of sec.tasks) {
      if (t.completed) continue;
      rows.push([String(rows.length + 1), `${t.name} (${sec.name})`, t.assignee?.name || "[Nombre]", fmtShort(t.due_on)]);
    }
  }
  if (rows.length === 0) rows.push(["1", "Ninguno", "—", "—"]);
  return gridTable(["No.", "Pendiente o compromiso", "Responsable", "Fecha compromiso"], [600, 4800, 2400, 2280], rows);
}

function desviacion(due: string | null, closed: string): string {
  if (!due) return "[+/- __ días] · [motivo, si aplica]";
  const d = daysBetween(due, closed);
  if (d === null) return "[+/- __ días] · [motivo, si aplica]";
  if (d === 0) return "Sin desviación";
  const dias = Math.abs(d) === 1 ? "día" : "días";
  return d > 0 ? `+${d} ${dias} · [motivo]` : `−${Math.abs(d)} ${dias} (antes de lo planeado)`;
}

/** Objetivo (primera línea de la descripción) y el resto como alcance. */
function objetivoYAlcance(notes: string, sections: SectionGroup[]): { objetivo: string; alcance: string[] } {
  const lines = (notes || "")
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
  const objetivo = lines[0] || "[Descripción del objetivo del proyecto registrada en el plan de trabajo.]";
  const alcance =
    lines.length > 1
      ? lines.slice(1)
      : sections.filter((s) => s.tasks.length > 0).map((s) => `${s.name} (${s.tasks.length} ${s.tasks.length === 1 ? "tarea" : "tareas"})`);
  return { objetivo, alcance: alcance.length ? alcance : ["[Elemento del alcance.]"] };
}

export async function buildActaCierre(opts: BuildOptions): Promise<Buffer> {
  const { data, lecciones } = opts;
  const sponsor = opts.sponsor.trim();
  const contacto = opts.contactoCliente.trim();
  const cliente = (opts.cliente || "").trim();
  const project = data.project;
  const projectName = project.name || "Proyecto";
  const { code } = splitProjectName(projectName);
  const closed = todayIso(opts.now);
  const lider = project.owner?.name || "[Nombre]";
  const pct = `${data.totals.pct}%`;
  const clienteTxt = cliente || "[Cliente]";
  const pais = detectCountry(projectName);

  const parts: string[] = [];

  parts.push(
    cover({
      titleLines: ["ACTA DE CIERRE", "DE PROYECTO"],
      project: projectName,
      ficha: [
        ["Documento", "Acta de cierre de proyecto"],
        ["Nombre del proyecto", projectName],
        ["Cliente", clienteLine(cliente, projectName)],
        ["Contrato u orden de compra", "[Número]"],
        ["Fecha de inicio", fmtLong(project.start_on || project.created_at)],
        ["Fecha de cierre", fmtLong(closed)],
        ["Líder del proyecto", lider],
        [PROJECT_MANAGER_ROLE, PROJECT_MANAGER_NAME],
        ["Sponsor (Data Express)", "[Nombre]"],
        ["Sponsor del cliente", sponsor || "[Nombre]"],
        ["Avance al cierre", `${pct} (${data.totals.completed} de ${data.totals.tasks} tareas)`],
        ["Confidencialidad", "Uso restringido — documento contractual"],
      ],
      tagline: "Documento contractual de cierre del proyecto",
    })
  );

  // 1. Resumen ejecutivo
  parts.push(heading("1. RESUMEN EJECUTIVO"));
  const pendTxt =
    data.totals.pending > 0
      ? ` Quedan ${data.totals.pending} ${data.totals.pending === 1 ? "actividad pendiente registrada" : "actividades pendientes registradas"} en la sección 5.`
      : "";
  parts.push(
    body(
      `Mediante el presente documento se formaliza el cierre del proyecto “${projectName}”, ejecutado por Data Express Latinoamérica para ${clienteTxt}. Al momento del cierre se registra un avance del ${pct}, con ${data.totals.completed} de ${data.totals.tasks} tareas completadas.${pendTxt} Este documento, una vez firmado por las partes, constituye la aceptación formal de los entregables y la conclusión de las actividades del proyecto.`
    )
  );

  // 2. Identificación
  parts.push(heading("2. IDENTIFICACIÓN DEL PROYECTO"));
  parts.push(
    kvTable([
      ["Nombre del proyecto", projectName],
      ["Cliente", clienteLine(cliente, projectName)],
      ["Contrato u orden de compra", "[Número y fecha]"],
      ["Fecha de inicio planeada", fmtLong(project.start_on)],
      ["Fecha de cierre planeada", fmtLong(project.due_on)],
      ["Fecha de cierre real", fmtLong(closed)],
      ["Desviación del cronograma", desviacion(project.due_on, closed)],
      ["Líder del proyecto", lider],
      [PROJECT_MANAGER_ROLE, PROJECT_MANAGER_NAME],
      ["Sponsor (Patrocinador)", sponsor || "[Nombre]"],
      ["Contacto técnico del cliente", contacto || "[Nombre y correo]"],
    ])
  );

  // 3. Objetivos y alcance
  const { objetivo, alcance } = objetivoYAlcance(project.notes, data.sections);
  parts.push(heading("3. OBJETIVOS Y ALCANCE DEL PROYECTO"));
  parts.push(labeled("Objetivo:", objetivo, { keepNext: true }));
  parts.push(labeled("Alcance incluido:", "", { after: 40, keepNext: true }));
  for (const a of alcance) parts.push(bullet(a));
  parts.push(labeled("Fuera de alcance:", "", { after: 40, before: 80, keepNext: true }));
  parts.push(bullet("[Elemento excluido o “Ninguno”.]"));

  // 4. Entregables
  parts.push(heading("4. ENTREGABLES"));
  parts.push(entregablesTable(data.sections));
  parts.push(note("Estados: ☒ Completado · ☐ Pendiente (registrado en la sección 5). Las subtareas se listan debajo de cada entregable."));

  // 5. Pendientes
  parts.push(heading("5. PENDIENTES Y COMPROMISOS POSTERIORES"));
  parts.push(pendientesTable(data.sections));
  parts.push(note("Lo que no figure en esta tabla se considera concluido."));

  // 6. Soporte y garantía
  parts.push(heading("6. SOPORTE Y GARANTÍA POSTERIOR AL CIERRE"));
  parts.push(
    kvTable([
      ["Periodo de garantía o soporte", "[Fecha de inicio a fecha de fin]"],
      ["Alcance", "[Qué cubre y qué no cubre]"],
      ["Canales de atención", "[Correo, teléfono, portal de tickets]"],
      ["Horario y tiempos de respuesta", "[Según SLA; referencia al contrato o anexo]"],
      ["Contacto de soporte", "[Nombre, correo, teléfono]"],
    ])
  );

  // 7. Aceptación y firmas
  parts.push(heading("7. ACEPTACIÓN Y FIRMAS"));
  parts.push(
    body(
      "Las partes firmantes declaran haber revisado los entregables descritos en este documento y aceptan formalmente el cierre del proyecto. Cualquier actividad posterior, salvo los pendientes de la sección 5 y el soporte de la sección 6, se considera fuera del alcance original y será atendida bajo un nuevo acuerdo.",
      { keepNext: true }
    )
  );
  parts.push(
    signaturesTable([
      { name: sponsor, role: "Sponsor del proyecto", org: `Sponsor del cliente · ${clienteTxt}` },
      { name: project.owner?.name || "", role: "Líder del proyecto", org: "Líder del proyecto · Data Express" },
      { name: contacto, role: "Contacto técnico", org: `Contacto técnico del cliente · ${clienteTxt}` },
      { name: PROJECT_MANAGER_NAME, role: PROJECT_MANAGER_ROLE, org: `${PROJECT_MANAGER_ROLE} · Data Express` },
    ])
  );
  parts.push(
    para(
      run(`Lugar y fecha de firma: [Ciudad], ${pais === OTHER_COUNTRY ? "[País]" : pais}, [DD] de [mes] de [AAAA]`, {
        bold: true,
        color: "0D4F8B",
        size: 20,
      }),
      { before: 200, after: 100, align: "center" }
    )
  );

  // Sección interna
  parts.push(pageBreak());
  parts.push(internalBanner("SECCIÓN INTERNA: ELIMINAR ANTES DE ENVIAR AL CLIENTE"));
  parts.push(heading("CONTROL INTERNO DE EMISIÓN"));
  parts.push(
    table(
      [2200, 2613, 2613, 2654],
      [
        [
          { content: "Control", kind: "header" },
          { content: "Elaboró (líder / PM)", kind: "header" },
          { content: "Revisó (gerencia de proyectos)", kind: "header" },
          { content: "Autorizó (sponsor)", kind: "header" },
        ],
        [{ content: "Nombre", kind: "label" }, { content: project.owner?.name || "" }, { content: "" }, { content: "" }],
        [{ content: "Fecha", kind: "label" }, { content: fmtShort(closed) }, { content: "" }, { content: "" }],
        [{ content: "Firma", kind: "label" }, { content: "" }, { content: "" }, { content: "" }],
      ],
      { headerRow: true }
    )
  );
  parts.push(spacer(200));
  parts.push(heading("LISTA DE VERIFICACIÓN PREVIA A LA FIRMA"));
  const checks = [
    "Todos los entregables están completos y su estado coincide con la herramienta de gestión del proyecto",
    "Existe evidencia de aceptación del cliente (UAT, correos, actas de pruebas)",
    "Los pendientes están registrados con responsable y fecha, o se indicó “Ninguno”",
    "Fechas, desviaciones y avance coinciden con el plan de trabajo",
    "Soporte y garantía descritos conforme al contrato",
    "Los firmantes del cliente están autorizados para aceptar el cierre",
    "Documentación técnica y credenciales entregadas por canal seguro y sin datos sensibles en el acta",
    "Cierre administrativo coordinado (facturación, licencias, garantías)",
    "Acta firmada archivada en el repositorio del proyecto y cierre registrado en la herramienta de gestión",
  ];
  parts.push(gridTable(["Verificación", "Sí", "No", "N/A"], [6900, 900, 900, 1380], checks.map((c) => [c, "", "", ""])));
  parts.push(spacer(200));
  parts.push(heading("LECCIONES APRENDIDAS (USO INTERNO)"));
  const lessonLines = lecciones
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
  // El formulario recibe las lecciones como texto libre: cada línea ocupa la fila
  // completa y se deja una fila vacía para clasificarlas si hace falta.
  const lessonRows: Cell[][] = [
    [
      { content: "Qué funcionó", kind: "header" },
      { content: "Qué mejorar", kind: "header" },
      { content: "Acción propuesta y responsable", kind: "header" },
    ],
    ...lessonLines.map((l): Cell[] => [{ content: l, span: 3 }]),
    [{ content: "" }, { content: "" }, { content: "" }],
  ];
  parts.push(table([3360, 3360, ACTA_W - 6720], lessonRows, { headerRow: true }));

  return renderActa({
    title: `Acta de cierre - ${projectName}`,
    docTitle: "ACTA DE CIERRE DE PROYECTO",
    formCode: ACTA_CIERRE_FORM_CODE,
    project: projectName,
    code: code || projectName,
    dateLine: `Fecha de cierre: ${fmtShort(closed)}`,
    body: parts.join(""),
  });
}
