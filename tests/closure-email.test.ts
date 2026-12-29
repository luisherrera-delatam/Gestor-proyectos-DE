import { describe, expect, it } from "vitest";
import { buildClosureEmail, mailtoHref, splitProjectName } from "@/lib/closure-email";
import type { AsanaTask, ProjectData } from "@/lib/asana";

const task = (name: string, completed: boolean): AsanaTask =>
  ({ gid: name, name, completed, completed_at: null, start_on: null, due_on: null, notes: "", assignee: null, memberships: [] }) as AsanaTask;

function data(pending: number): ProjectData {
  const done = [task("Configuración", true), task("Capacitación", true)];
  const open = Array.from({ length: pending }, (_, i) => task(`Pendiente ${i + 1}`, false));
  return {
    project: {
      gid: "1",
      name: "CO-27-IE-004: DROGUERIA PHARMALUCY (FE Y DS)",
      notes: "",
      owner: { name: "María del Sol Castañeda" },
      start_on: "2027-01-05",
      due_on: "2027-01-20",
      current_status: null,
      created_at: null,
      modified_at: null,
    },
    sections: [
      { name: "Implementación", tasks: done },
      { name: "Cierre", tasks: open },
      { name: "Vacía", tasks: [] },
    ],
    totals: { tasks: 2 + pending, completed: 2, pending, pct: Math.round((2 / (2 + pending)) * 100), subtasks: 0, subtasksCompleted: 0 },
  } as unknown as ProjectData;
}

describe("correo de cierre", () => {
  it("separa código y nombre del proyecto", () => {
    expect(splitProjectName("MX-26-DS-007: ANTICIPOS")).toEqual({ code: "MX-26-DS-007", title: "ANTICIPOS" });
    expect(splitProjectName("PE-26-DS-002 GENERACION DE GRER")).toEqual({ code: "PE-26-DS-002", title: "GENERACION DE GRER" });
    expect(splitProjectName("EC DESARROLLO DX ECUADOR")).toEqual({ code: null, title: "EC DESARROLLO DX ECUADOR" });
  });

  it("arma asunto y cuerpo con entregables, fechas y firma del PM", () => {
    const e = buildClosureEmail({ data: data(0), contacto: "Ing. Pérez", now: new Date("2027-01-21T18:00:00Z") });
    expect(e.subject).toBe("Cierre del proyecto DROGUERIA PHARMALUCY (FE Y DS) (CO-27-IE-004) – solicitud de conformidad");
    expect(e.body).toContain("Estimado(a) Ing. Pérez:");
    expect(e.body).toContain("- Fecha de entrega comprometida: 20/01/2027");
    expect(e.body).toContain("- Fecha de cierre: 21/01/2027");
    expect(e.body).toContain("- Implementación: completado");
    expect(e.body).not.toContain("Vacía");
    expect(e.body).toContain("confirmar su conformidad");
    expect(e.body).toContain("María del Sol Castañeda");
    expect(e.warnings).toEqual([]);
  });

  it("menciona las tareas pendientes y avisa al PM", () => {
    const e = buildClosureEmail({ data: data(7) });
    expect(e.body).toContain("Quedan 7 actividades pendientes");
    expect(e.body).toContain("- … y 2 más");
    expect(e.body).toContain("Estimado cliente:");
    expect(e.warnings.join(" ")).toMatch(/7 tareas pendientes/);
    expect(e.warnings.join(" ")).toMatch(/Sin contacto/);
  });

  it("genera el enlace mailto con saltos de línea CRLF", () => {
    const href = mailtoHref({ subject: "Cierre – A", body: "Hola\nfin" }, "a@b.com");
    expect(href).toBe("mailto:a%40b.com?subject=Cierre%20%E2%80%93%20A&body=Hola%0D%0Afin");
  });
});
