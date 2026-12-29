/**
 * Acta de Inicio de Proyecto con el diseño de la plantilla corporativa
 * (lib/templates/acta.docx, mismo formato que el Acta de Cierre FO-PRY-001).
 *
 * Combina datos de Asana (nombre, fechas, secciones = etapas, tareas =
 * entregables, responsables = equipo) con la estructura del Acta de Inicio de
 * referencia (objetivos, supuestos, restricciones, riesgos y criterios de
 * aceptación), adaptable por las partes al firmar.
 */

import type { ProjectData } from "./asana";
import {
  ACTA_W,
  body as bodyPara,
  bullet,
  cover,
  fmtLong,
  fmtShort,
  gridTable,
  heading,
  kvTable,
  note,
  numbered,
  renderActa,
  signaturesTable,
  subheading,
  todayIso,
} from "./acta-docx";
import { splitProjectName } from "./closure-email";
import { sanitizeFilename } from "./docx-chrome";
import { clienteLine } from "./docx-builder";
import { PROJECT_MANAGER_NAME, PROJECT_MANAGER_ROLE, getRoleForEmail } from "./team-roles";

/** Código del formato del Acta de Inicio (propuesto; confirmar con Gestión de Calidad). */
export const ACTA_INICIO_FORM_CODE = "FO-PRY-002";

interface AssigneeWithRole {
  name: string;
  email: string | null;
  role: string;
}

/**
 * Devuelve la lista única de personas asignadas a tareas/subtareas del
 * proyecto, junto con su cargo derivado del mapa email → cargo de
 * team-roles.ts. La clave de deduplicación es el email cuando existe; si
 * no, el nombre.
 */
function uniqueAssignees(data: ProjectData): AssigneeWithRole[] {
  const byKey = new Map<string, AssigneeWithRole>();
  const add = (name: string | undefined, email: string | null | undefined) => {
    if (!name) return;
    const key = (email || name).trim().toLowerCase();
    if (byKey.has(key)) return;
    byKey.set(key, {
      name,
      email: email ?? null,
      role: getRoleForEmail(email),
    });
  };
  for (const sec of data.sections) {
    for (const t of sec.tasks) {
      add(t.assignee?.name, t.assignee?.email);
      for (const s of t.subtasks || []) {
        add(s.assignee?.name, s.assignee?.email);
      }
    }
  }
  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function cronogramaTable(data: ProjectData): string {
  const rows: [string, string, string, string][] = data.sections
    .map((sec, idx) => {
      const dates = sec.tasks
        .flatMap((t) => [t.start_on, t.due_on])
        .filter((d): d is string => !!d)
        .sort();
      const inicio = dates[0] ? fmtLong(dates[0]) : "—";
      const fin = dates[dates.length - 1] ? fmtLong(dates[dates.length - 1]) : "—";
      return [
        String(idx + 1),
        sec.name,
        `${sec.tasks.length}`,
        inicio === fin ? inicio : `${inicio} → ${fin}`,
      ] as [string, string, string, string];
    })
    .filter((r) => r[2] !== "0");

  if (rows.length === 0) {
    rows.push(["1", "Sin secciones en el proyecto de Asana", "0", "—"]);
  }
  return gridTable(["#", "Etapa", "Tareas", "Período estimado"], [600, ACTA_W - 600 - 1100 - 3400, 1100, 3400], rows);
}

function entregablesTable(data: ProjectData): string {
  const rows: string[][] = [];
  for (const sec of data.sections) {
    for (const t of sec.tasks) {
      rows.push([String(rows.length + 1), t.name, sec.name, t.assignee?.name || "Por asignar"]);
    }
  }
  if (rows.length === 0) rows.push(["1", "Sin tareas registradas en Asana", "—", "—"]);
  return gridTable(["#", "Entregable / Tarea", "Etapa (sección)", "Responsable"], [600, ACTA_W - 600 - 2900 - 2500, 2900, 2500], rows);
}

function stakeholdersTable(data: ProjectData, sponsor: string, contacto: string, cliente: string): string {
  const ownerName = data.project.owner?.name || "[Nombre]";
  const ownerEmail = data.project.owner?.email ?? null;
  const ownerRole = ownerEmail ? getRoleForEmail(ownerEmail) : "Líder del proyecto";
  const org = cliente || "Cliente";
  const rows: string[][] = [
    ["Patrocinador (Sponsor)", sponsor || "[Nombre]", org],
    ["Líder del proyecto", ownerName, ownerRole],
    [PROJECT_MANAGER_ROLE, PROJECT_MANAGER_NAME, PROJECT_MANAGER_ROLE],
    ["Contacto técnico del cliente", contacto || "[Nombre y correo]", org],
  ];
  for (const a of uniqueAssignees(data)) {
    if (a.name === ownerName || a.name === PROJECT_MANAGER_NAME) continue;
    rows.push(["Miembro del equipo", a.name, a.role]);
  }
  return gridTable(["Rol formal", "Nombre", "Cargo / Organización"], [3000, 3500, ACTA_W - 6500], rows);
}

const RACI: string[][] = [
      ["Provisión del servidor y sistema operativo", "R + A", "C"],
      ["Adquisición de licencias de software base", "R + A", "C"],
      ["Gestión del certificado digital SUNAT", "R + A", "C"],
      ["Instalación de SQL Server", "R", "C"],
      ["Configuración del motor SQL Server", "C", "R"],
      ["Despliegue de aplicaciones en IIS", "I", "R"],
      ["Configuración de OSE y conectividad", "C", "R"],
      ["Pruebas funcionales en demo", "C", "R"],
      ["Pruebas de carga", "I", "R"],
      ["Pase a producción", "A", "R"],
      ["Capacitación al equipo de operaciones", "C", "R"],
      ["Operación diaria post go-live", "R", "C"],
      ["Aceptación final del proyecto", "A", "R"],
    ];

const RIESGOS: string[][] = [
      ["R1", "Retraso en la provisión del servidor", "Media", "Alto", "Compromiso temprano del cliente; alertas semanales en seguimiento."],
      ["R2", "Retraso en la entrega del certificado digital SUNAT", "Media", "Alto", "Iniciar la gestión con la EC en la primera semana del proyecto."],
      ["R3", "Proxy corporativo con inspección TLS rompe WS-Security", "Baja", "Alto", "Validar política de red en kickoff; solicitar excepción para hosts del OSE."],
      ["R4", "Falta de disponibilidad del equipo técnico del cliente", "Media", "Medio", "Definir contactos primarios y suplentes; cronograma semanal de seguimiento."],
      ["R5", "Volumen real supera el cálculo estimado", "Baja", "Medio", "Plan de escalamiento documentado en Requisitos de Servidor."],
      ["R6", "Indisponibilidad del OSE durante el go-live", "Baja", "Alto", "Plan de contingencia con segundo OSE configurado."],
    ];

export interface BuildInicioOptions {
  data: ProjectData;
  sponsor: string;
  contactoCliente: string;
  /** Razón social del cliente (opcional). */
  cliente?: string;
  now?: Date;
}

export async function buildActaInicio(opts: BuildInicioOptions): Promise<Buffer> {
  const { data } = opts;
  const sponsor = opts.sponsor.trim();
  const contacto = opts.contactoCliente.trim();
  const cliente = (opts.cliente || "").trim();
  const projectName = data.project.name || "Proyecto sin nombre";
  const { code } = splitProjectName(projectName);
  const inicioIso = data.project.start_on || (data.project.created_at || "").slice(0, 10) || todayIso(opts.now);
  const fechaInicio = fmtLong(inicioIso);
  const fechaFin = fmtLong(data.project.due_on);
  const lider = data.project.owner?.name || "[Nombre]";
  const clienteTxt = cliente || "[Cliente]";

  const parts: string[] = [];
  parts.push(
    cover({
      titleLines: ["ACTA DE INICIO", "DE PROYECTO"],
      project: projectName,
      ficha: [
        ["Documento", "Acta de inicio de proyecto (Project Charter)"],
        ["Nombre del proyecto", projectName],
        ["Cliente", clienteLine(cliente, projectName)],
        ["Contrato u orden de compra", "[Número]"],
        ["Fecha de inicio", fechaInicio],
        ["Fecha de cierre planeada", fechaFin],
        ["Líder del proyecto", lider],
        [PROJECT_MANAGER_ROLE, PROJECT_MANAGER_NAME],
        ["Sponsor del cliente", sponsor || "[Nombre]"],
        ["Tareas planeadas", `${data.totals.tasks} en ${data.sections.length} ${data.sections.length === 1 ? "etapa" : "etapas"}`],
        ["Confidencialidad", "Uso restringido — documento contractual"],
      ],
      tagline: "Documento contractual de arranque del proyecto",
    })
  );

  // 1. Introducción
  parts.push(heading("1. INTRODUCCIÓN"));
  parts.push(
    bodyPara(
      `El presente documento constituye el Acta de Inicio del proyecto “${projectName}”, ejecutado por Data Express Latinoamérica para ${clienteTxt}. Formaliza el arranque del proyecto, identifica a las partes involucradas, define el alcance y los entregables, y deja constancia de los responsables y las restricciones del trabajo a ejecutar.`
    )
  );
  parts.push(
    bodyPara("Una vez firmado por las partes, este documento constituye la autorización formal para iniciar las actividades del cronograma.")
  );
  parts.push(subheading("Propósito del documento"));
  for (const b of [
    "Formalizar el inicio del proyecto y obtener el compromiso de las partes.",
    "Establecer el alcance, los objetivos y los entregables esperados.",
    "Identificar a los responsables y su nivel de involucramiento.",
    "Documentar supuestos, restricciones y riesgos identificados al inicio del proyecto.",
    "Definir los criterios de aceptación que permitirán declarar el proyecto como exitosamente concluido.",
  ])
    parts.push(bullet(b));

  // 2. Identificación
  parts.push(heading("2. IDENTIFICACIÓN DEL PROYECTO"));
  parts.push(
    kvTable([
      ["Nombre del proyecto", projectName],
      ["Cliente", clienteLine(cliente, projectName)],
      ["Contrato u orden de compra", "[Número y fecha]"],
      ["Fecha de inicio planeada", fechaInicio],
      ["Fecha de cierre planeada", fechaFin],
      ["Patrocinador (Sponsor)", sponsor || "[Nombre]"],
      ["Líder del proyecto", lider],
      [PROJECT_MANAGER_ROLE, PROJECT_MANAGER_NAME],
      ["Contacto técnico del cliente", contacto || "[Nombre y correo]"],
      ["Tareas planeadas", `${data.totals.tasks}`],
      ["Etapas (secciones)", `${data.sections.length}`],
    ])
  );

  // 3. Justificación
  parts.push(heading("3. JUSTIFICACIÓN DEL PROYECTO"));
  const notas = (data.project.notes || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (notas.length) for (const l of notas) parts.push(bodyPara(l));
  else parts.push(bodyPara("[Motivo del proyecto y necesidad del cliente que atiende, según la propuesta o el contrato.]"));

  // 4. Objetivos
  parts.push(heading("4. OBJETIVOS DEL PROYECTO"));
  parts.push(subheading("Objetivo general"));
  parts.push(
    bodyPara(
      `Implementar el proyecto “${projectName}” cumpliendo el alcance, cronograma y entregables definidos en el plan de trabajo de Asana, garantizando la entrega operativa y la aceptación formal por parte del cliente.`
    )
  );
  parts.push(subheading("Objetivos específicos"));
  const etapas = data.sections.filter((s) => s.tasks.length > 0);
  if (etapas.length) {
    for (const sec of etapas) {
      parts.push(bullet(`Completar la etapa “${sec.name}” con sus ${sec.tasks.length} ${sec.tasks.length === 1 ? "tarea asociada" : "tareas asociadas"}.`));
    }
  } else {
    parts.push(bullet("No se registraron etapas (secciones) en el proyecto de Asana al momento de generar este documento."));
  }

  // 5. Alcance
  parts.push(heading("5. ALCANCE DEL PROYECTO"));
  parts.push(subheading("Incluye"));
  for (const b of [
    "Las tareas y subtareas detalladas en el plan de trabajo de Asana, agrupadas por sección/etapa.",
    "La gestión, el seguimiento y la documentación de cada uno de los entregables listados.",
    "La capacitación al equipo de operaciones del cliente conforme al alcance contractual.",
    "La entrega de la documentación operativa asociada al proyecto.",
  ])
    parts.push(bullet(b));
  parts.push(subheading("No incluye"));
  for (const b of [
    "Modificaciones de alcance no contempladas en el plan de trabajo aprobado.",
    "Funcionalidades nuevas no definidas en el contrato comercial.",
    "Migración de datos históricos no especificada (cotizable por separado).",
    "Soporte funcional posterior al período de acompañamiento contractual (cotizable por separado).",
  ])
    parts.push(bullet(b));

  // 6. Entregables
  parts.push(heading("6. ENTREGABLES DEL PROYECTO"));
  parts.push(entregablesTable(data));
  parts.push(note("Entregables = tareas del plan de trabajo en Asana, con su etapa y responsable asignado."));

  // 7. Equipo y RACI
  parts.push(heading("7. STAKEHOLDERS Y ROLES"));
  parts.push(subheading("Equipo del proyecto"));
  parts.push(stakeholdersTable(data, sponsor, contacto, cliente));
  parts.push(subheading("Matriz de responsabilidades (RACI simplificado)"));
  parts.push(gridTable(["Actividad", "Cliente", "Data Express"], [ACTA_W - 4400, 2200, 2200], RACI));
  parts.push(note("R = Responsable de ejecutar · A = Aprueba · C = Consultado · I = Informado"));

  // 8. Cronograma
  parts.push(heading("8. CRONOGRAMA DE ALTO NIVEL"));
  parts.push(
    bodyPara(
      "El proyecto se ejecuta en las etapas listadas a continuación. El detalle de tareas, dependencias y fechas se gestiona en el tablero Asana del proyecto."
    )
  );
  parts.push(cronogramaTable(data));

  // 9. Supuestos
  parts.push(heading("9. SUPUESTOS DEL PROYECTO"));
  for (const b of [
    "El cliente cuenta con personal técnico disponible para las actividades que le corresponden según la matriz RACI.",
    "El cliente cuenta con licencias vigentes y certificados necesarios al momento del despliegue.",
    "La conectividad de red entre el servidor y los servicios externos (OSE/SUNAT) no presenta restricciones que rompan los protocolos requeridos.",
    "El equipo de Data Express dispone de acceso al servidor (por VPN, jump host o RDP autorizado) durante toda la implementación.",
    "El volumen estimado no será superado significativamente durante el primer año de operación.",
  ])
    parts.push(bullet(b));

  // 10. Restricciones
  parts.push(heading("10. RESTRICCIONES DEL PROYECTO"));
  for (const b of [
    "La plataforma DX se ejecuta exclusivamente sobre .NET Framework 4.8 y SQL Server.",
    "La firma de comprobantes XML utiliza el algoritmo XMLDSIG con certificados X.509 autorizados por SUNAT.",
    "La retención de información cumple un mínimo de 10 años en base de datos, conforme a SUNAT.",
    "El cronograma se ajusta a la disponibilidad del cliente para entregar el servidor en la fecha comprometida.",
    "El acompañamiento post go-live tiene una duración fija definida contractualmente.",
  ])
    parts.push(bullet(b));

  // 11. Riesgos
  parts.push(heading("11. RIESGOS IDENTIFICADOS"));
  parts.push(gridTable(["#", "Riesgo", "Probabilidad", "Impacto", "Mitigación"], [600, 3000, 1500, 1100, ACTA_W - 6200], RIESGOS));

  // 12. Criterios de aceptación
  parts.push(heading("12. CRITERIOS DE ACEPTACIÓN DEL PROYECTO"));
  parts.push(bodyPara("El proyecto se considera exitosamente concluido cuando se cumplan todos los siguientes criterios:"));
  [
    "Todas las tareas y entregables del plan de trabajo en Asana han sido completados y validados.",
    "La plataforma DX está operativa en el ambiente acordado (demo y/o productivo).",
    "Las pruebas funcionales han sido ejecutadas con resultado satisfactorio.",
    "La capacitación al equipo de operaciones del cliente se completó conforme al alcance.",
    "La documentación operativa fue entregada y aceptada por el cliente.",
    "El acta de cierre del proyecto fue firmada por ambas partes.",
  ].forEach((c, i) => parts.push(numbered(i + 1, c)));

  // 13. Aprobaciones
  parts.push(heading("13. APROBACIONES"));
  parts.push(
    bodyPara(
      "La firma del presente documento por parte de los representantes autorizados del cliente y de Data Express constituye la autorización formal para iniciar las actividades del proyecto descritas en esta Acta de Inicio.",
      { keepNext: true }
    )
  );
  parts.push(
    signaturesTable([
      { name: sponsor, role: "Sponsor del proyecto", org: `Sponsor del cliente · ${clienteTxt}` },
      { name: data.project.owner?.name || "", role: "Líder del proyecto", org: "Líder del proyecto · Data Express" },
      { name: contacto, role: "Contacto técnico", org: `Contacto técnico del cliente · ${clienteTxt}` },
      { name: PROJECT_MANAGER_NAME, role: PROJECT_MANAGER_ROLE, org: `${PROJECT_MANAGER_ROLE} · Data Express` },
    ])
  );

  return renderActa({
    title: `Acta de inicio - ${projectName}`,
    docTitle: "ACTA DE INICIO DE PROYECTO",
    formCode: ACTA_INICIO_FORM_CODE,
    project: projectName,
    code: code || projectName,
    dateLine: `Fecha de inicio: ${fmtShort(inicioIso)}`,
    body: parts.join(""),
  });
}

export { sanitizeFilename };
