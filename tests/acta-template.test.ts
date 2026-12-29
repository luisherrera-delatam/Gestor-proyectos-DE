import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildActaCierre } from "@/lib/docx-builder";
import { buildActaInicio } from "@/lib/docx-acta-inicio";
import { daysBetween, fmtLong, fmtShort, todayIso } from "@/lib/acta-docx";
import type { AsanaTask, ProjectData } from "@/lib/asana";

const task = (name: string, completed: boolean, due: string | null = null, subtasks: AsanaTask[] = []): AsanaTask =>
  ({
    gid: name,
    name,
    completed,
    completed_at: null,
    start_on: null,
    due_on: due,
    notes: "",
    assignee: { gid: "a", name: "Andrés Rojas" },
    memberships: [],
    subtasks,
  }) as AsanaTask;

function data(): ProjectData {
  return {
    project: {
      gid: "1",
      name: "CO-26-IE-004: DROGUERIA <PHARMALUCY> & CIA",
      notes: "Implementar facturación electrónica.\nIntegración con el ERP",
      owner: { gid: "o", name: "María del Sol" },
      start_on: "2026-11-02",
      due_on: "2026-12-18",
      current_status: null,
      created_at: null,
      modified_at: null,
    },
    sections: [
      { name: "Configuración", tasks: [task("Configurar emisor", true, null, [task("Cargar plantillas", true)])] },
      { name: "Cierre", tasks: [task("Capacitación a usuarios", false, "2027-01-08")] },
    ],
    totals: { tasks: 2, completed: 1, pending: 1, pct: 50, subtasks: 1, subtasksCompleted: 1 },
  } as unknown as ProjectData;
}

async function parts(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const text = async (name: string) =>
    [...(await zip.file(name)!.async("string")).matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("|");
  return { zip, doc: await text("word/document.xml"), header: await text("word/header1.xml"), footer: await text("word/footer1.xml") };
}

const now = new Date("2026-12-28T18:00:00Z");

describe("actas con la plantilla corporativa", () => {
  it("Acta de Cierre: llena encabezado, ficha, entregables y pendientes", async () => {
    const buf = await buildActaCierre({
      data: data(),
      sponsor: "Ing. Carlos Méndez",
      contactoCliente: "Paula Gómez",
      lecciones: "Pedir certificados antes",
      cliente: "Droguería Pharmalucy S.A.S.",
      now,
    });
    const { zip, doc, header, footer } = await parts(buf);
    expect(header).toContain("ACTA DE CIERRE DE PROYECTO");
    expect(header).toContain("Código: FO-PRY-001 · Versión 00");
    expect(header).toContain("Proyecto: CO-26-IE-004");
    expect(header).toContain("Fecha de cierre: 28/12/2026");
    expect(header).not.toContain("{{");
    expect(footer).toContain("USO RESTRINGIDO");
    // Caracteres especiales escapados correctamente.
    expect(doc).toContain("CO-26-IE-004: DROGUERIA &lt;PHARMALUCY&gt; &amp; CIA");
    expect(doc).toContain("Droguería Pharmalucy S.A.S. · Colombia");
    expect(doc).toContain("Desviación del cronograma|+10 días · [motivo]");
    expect(doc).toContain("☒ Cargar plantillas");
    expect(doc).toContain("☐ Pendiente");
    expect(doc).toContain("Capacitación a usuarios (Cierre)|Andrés Rojas|08/01/2027");
    expect(doc).toContain("Objetivo:| Implementar facturación electrónica.");
    expect(doc).toContain("Pedir certificados antes");
    expect(doc).toContain("SECCIÓN INTERNA: ELIMINAR ANTES DE ENVIAR AL CLIENTE");
    expect(doc).not.toContain("{{BODY}}");
    expect(doc).not.toContain("Texto guía");
    expect(zip.file("word/comments.xml")).toBeNull();
  });

  it("Acta de Cierre sin pendientes indica «Ninguno» y deja corchetes en lo desconocido", async () => {
    const d = data();
    d.sections = [d.sections[0]];
    d.totals = { ...d.totals, tasks: 1, completed: 1, pending: 0, pct: 100 };
    const { doc } = await parts(await buildActaCierre({ data: d, sponsor: "", contactoCliente: "", lecciones: "", now }));
    expect(doc).toContain("1|Ninguno|—|—");
    expect(doc).toContain("[Razón social del cliente] · Colombia");
    expect(doc).toContain("[Nombre y correo]");
  });

  it("Acta de Inicio: mismo diseño con su propio código y fecha de inicio", async () => {
    const buf = await buildActaInicio({ data: data(), sponsor: "Ing. Carlos Méndez", contactoCliente: "", cliente: "Pharmalucy", now });
    const { doc, header } = await parts(buf);
    expect(header).toContain("ACTA DE INICIO DE PROYECTO");
    expect(header).toContain("Código: FO-PRY-002 · Versión 00");
    expect(header).toContain("Fecha de inicio: 02/11/2026");
    expect(doc).toContain("ACTA DE INICIO");
    expect(doc).toContain("13. APROBACIONES");
    expect(doc).toContain("Sponsor del cliente · Pharmalucy");
  });

  it("formatea fechas sin desfase de zona horaria", () => {
    expect(fmtLong("2027-01-05")).toBe("5 de enero de 2027");
    expect(fmtShort("2027-01-05")).toBe("05/01/2027");
    expect(fmtShort(null)).toBe("[DD/MM/AAAA]");
    expect(daysBetween("2026-12-18", "2026-12-28")).toBe(10);
    // 23:30 del 31 en México sigue siendo 31 aunque en UTC ya sea 1.
    expect(todayIso(new Date("2027-01-01T05:30:00Z"))).toBe("2026-12-31");
  });
});
