import { describe, expect, it } from "vitest";
import { projectType, typeFromName, typeFromPortfolioName } from "@/lib/project-types";
import { buildPortfolioReport, type PortfolioProject } from "@/lib/portfolio-report";
import { detectCountry } from "@/lib/countries";
import { documentCode } from "@/lib/informe-ejecutivo";

describe("tipos de proyecto (Manual 2027)", () => {
  it("lee el tipo del código del nombre", () => {
    expect(typeFromName("MX-27-IH-004: GRUPO ALSEA – INTEGRACIÓN SAP")).toBe("IH");
    expect(typeFromName("PE-27-IE-001: CLIENTE")).toBe("IE");
    expect(typeFromName("DL-27-IN-002: MIGRACIÓN")).toBe("IN");
    expect(typeFromName("CO-26-DS-001: INTEGRACION ZAPHIRO")).toBe("DS");
    expect(typeFromName("PE-26-IP-110: ABIERTO")).toBe("IP");
    expect(typeFromName("Proyecto sin código")).toBeNull();
  });

  it("si falta el código, usa el portafolio de tipo más cercano", () => {
    expect(typeFromPortfolioName("DEL IH 2027")).toBe("IH");
    expect(typeFromPortfolioName("México IE 2027")).toBe("IE");
    expect(typeFromPortfolioName("DEL DES 2026")).toBe("DS");
    expect(typeFromPortfolioName("DEL IMP 2026")).toBe("IP");
    expect(typeFromPortfolioName("Colombia 2026")).toBeNull();
    expect(projectType("Implementación sin código", ["DEL GLOBAL 2027", "DEL IE 2027", "Perú IE 2027"])).toBe("IE");
    expect(projectType("Algo", ["DEL GLOBAL 2027", "DEL IN 2027"])).toBe("IN");
  });

  it("el informe guarda el tipo y el país de los proyectos 2027", () => {
    const p = (gid: string, name: string, path: string[]): PortfolioProject =>
      ({
        gid,
        name,
        resource_type: "project",
        completed: false,
        completed_at: null,
        due_on: "2027-03-01",
        archived: false,
        parentPortfolio: path.at(-1)!,
        portfolioPath: path,
      }) as PortfolioProject;
    const r = buildPortfolioReport(
      "DEL GLOBAL 2027",
      [
        p("1", "MX-27-IH-001: A", ["DEL GLOBAL 2027", "DEL IH 2027", "México IH 2027"]),
        p("2", "Sin código", ["DEL GLOBAL 2027", "DEL IE 2027", "Perú IE 2027"]),
        p("3", "DL-27-IN-001: Interno", ["DEL GLOBAL 2027", "DEL IN 2027"]),
      ],
      { now: new Date("2027-02-10T18:00:00Z"), month: "2027-01" }
    );
    expect(r.pending.map((x) => [x.type, x.country])).toEqual(
      expect.arrayContaining([
        ["IH", "México"],
        ["IE", "Perú"],
        ["IN", "DELATAM"],
      ])
    );
    expect(detectCountry("HN-27-IE-001: X")).toBe("Honduras");
    expect(documentCode(r, { section: "Informe de portafolio global 2027" })).toBe("PMO-GLOBAL-2027");
  });
});
