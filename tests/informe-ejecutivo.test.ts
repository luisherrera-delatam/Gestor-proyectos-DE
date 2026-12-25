import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  buildInformeEjecutivo,
  documentCode,
  joinEs,
  plainText,
  projectCode,
  splitTopLevel,
  informeFilename,
} from "@/lib/informe-ejecutivo";
import { buildPortfolioReport, previousPeriod, type PortfolioProject } from "@/lib/portfolio-report";

const NOW = new Date("2026-11-06T00:00:00Z"); // 5 nov 2026 en CDMX

function proj(p: Partial<PortfolioProject> & { gid: string; name: string }): PortfolioProject {
  return {
    resource_type: "project",
    completed: false,
    completed_at: null,
    due_on: null,
    archived: false,
    owner: { name: "Luis Herrera" },
    current_status_update: { status_type: "on_track", created_at: "2026-10-22T15:00:00Z" },
    parentPortfolio: "PE 2026",
    ...p,
  };
}

const PROJECTS = [
  proj({ gid: "1", name: "PE-26-DS-004: CREACIÓN DE INSTANCIA DE BD PERU", completed: true, completed_at: "2026-10-22T23:09:25Z", due_on: "2026-10-23" }),
  proj({ gid: "2", name: "MX-26-DS-007: ANTICIPOS & CONCILIACIÓN <v2>", completed: true, completed_at: "2026-10-28T22:55:14Z", due_on: "2026-10-26", parentPortfolio: "MX 2026" }),
  proj({ gid: "3", name: "CO-26-DS-001: INTEGRACION ZAPHIRO", due_on: "2026-09-15", parentPortfolio: "CO 2026" }),
  proj({ gid: "4", name: "MX-26-DS-008: INTEGRACION DX CON INTELISIS", parentPortfolio: "MX 2026", current_status_update: { status_type: "off_track", created_at: "2026-09-09T15:00:00Z" } }),
  proj({ gid: "5", name: "PE-26-DS-003: T.G.I FRIDAYS", due_on: "2026-11-16" }),
  proj({ gid: "6", name: "CR-26-DS-002: AUTO FACTURADOR", completed: true, completed_at: "2026-09-23T23:38:36Z", parentPortfolio: "CR 2026" }),
];

async function docText(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const doc = await zip.file("word/document.xml")!.async("string");
  const header = await zip.file("word/header1.xml")!.async("string");
  return { zip, doc, text: plainText(doc), header: plainText(header) };
}

describe("utilidades", () => {
  it("extrae el código del proyecto", () => {
    expect(projectCode("MX-26-DS-008: INTEGRACION DX")).toBe("MX-26-DS-008");
    expect(projectCode("PE-02: PE-26-DS-006 MIGRACION FE")).toBe("PE-26-DS-006");
    expect(projectCode("CR-DS-26-003: CAMBIOS")).toBe("CR-DS-26-003");
    expect(projectCode("EC DESARROLLO DX ECUADOR")).toBe("EC DESARROLLO DX ECUADOR");
  });

  it("une listas en español", () => {
    expect(joinEs(["a"])).toBe("a");
    expect(joinEs(["a", "b", "c"])).toBe("a, b y c");
  });

  it("separa los elementos de primer nivel respetando el anidamiento", () => {
    const els = splitTopLevel(
      '<w:p><w:r><w:t>a</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p/><w:p><w:t>b</w:t></w:p></w:tc></w:tr></w:tbl><w:sectPr/>'
    );
    expect(els).toHaveLength(3);
    expect(plainText(els[1])).toBe("b");
  });
});

describe("buildInformeEjecutivo", () => {
  const report = buildPortfolioReport("DEL DES 2026", PROJECTS, {
    now: NOW,
    owner: "Javier Ortega",
    subportfolios: 4,
    gid: "1212620077648424",
  });

  it("genera un .docx válido a partir de la plantilla con los datos del informe", async () => {
    const buf = await buildInformeEjecutivo(report, {
      elaboro: "Javier Ortega",
      section: "Informe de portafolio de implementaciones",
    });
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);

    const { zip, text, header } = await docText(buf);
    // La plantilla se conserva: estilos, logo, pies.
    expect(zip.file("word/styles.xml")).toBeTruthy();
    expect(Object.keys(zip.files).some((f) => f.startsWith("word/media/"))).toBe(true);

    expect(text).toContain("Informe ejecutivo – Portafolio DEL DES 2026");
    expect(text).toContain("01/10/2026 al 31/10/2026");
    expect(text).toContain("CO-26-DS-001: INTEGRACION ZAPHIRO");
    expect(text).toContain("Vencido 51 días");
    expect(text).toContain("Fuera de curso");
    expect(text).not.toContain("Fuera de curso (09/09)");
    // Columna "Último estatus" con la fecha completa.
    expect(text).toContain("Último estatus");
    expect(text).toContain("09/09/2026");
    expect(text).toContain("+2 días");
    expect(text).toContain("Finalizados fuera de octubre");
    // Los caracteres especiales se escapan (el XML sigue siendo válido).
    expect(text).toContain("ANTICIPOS &amp; CONCILIACIÓN &lt;v2&gt;");
    // No quedan datos de ejemplo de la plantilla.
    expect(text).not.toContain("Chihuanco");
    expect(text).not.toContain("claude.ai/artifact");
    expect(text).toContain("Informe de portafolio de implementaciones → Descargar Excel");

    expect(header).toContain("INFORME: PORTAFOLIO DEL DES 2026 – OCTUBRE");
    expect(header).toContain("Fecha de emisión: 05/11/2026");
  });

  it("regenera las filas de las tablas según los datos", async () => {
    const { doc } = await docText(await buildInformeEjecutivo(report));
    const body = doc.slice(doc.indexOf("<w:body>"), doc.indexOf("</w:body>"));
    const tables = splitTopLevel(body.slice("<w:body>".length)).filter((e) => e.startsWith("<w:tbl"));
    const rowsOf = (needle: string) => {
      const t = tables.find((x) => plainText(x).includes(needle))!;
      return (t.match(/<w:tr[\s>]/g) || []).length;
    };
    // Encabezado + 4 países (Colombia, Costa Rica, México, Perú) + total.
    expect(rowsOf("Finalizados fuera de")).toBe(6);
    // Encabezado + 2 finalizados en octubre.
    expect(rowsOf("Desviación")).toBe(3);
    // Encabezado + 3 abiertos.
    expect(rowsOf("Situación")).toBe(4);
    const t3 = tables.find((x) => plainText(x).includes("Situación"))!;
    expect((t3.match(/<w:gridCol /g) || []).length).toBe(8);
    // Cada fila tiene 8 celdas y los anchos suman el ancho de la tabla.
    for (const row of t3.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)!) {
      expect((row.match(/<w:tc>/g) || []).length).toBe(8);
    }
    const widths = Array.from(t3.matchAll(/<w:gridCol w:w="(\d+)"/g)).map((m) => Number(m[1]));
    expect(widths.reduce((a, b) => a + b, 0)).toBe(10080);
  });

  it("colorea el estatus de Asana según el estado del proyecto", async () => {
    const { doc } = await docText(await buildInformeEjecutivo(report));
    const t3 = splitTopLevel(doc.slice(doc.indexOf("<w:body>") + 8, doc.indexOf("</w:body>"))).find(
      (x) => x.startsWith("<w:tbl") && plainText(x).includes("Situación")
    )!;
    const cellOf = (text: string) =>
      Array.from(t3.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g))
        .map((m) => m[0])
        .find((c) => plainText(c).startsWith(text))!;
    const red = cellOf("Fuera de curso");
    expect(red).toContain('w:fill="FDE7E7"');
    expect(red).toContain('<w:color w:val="B42318"/>');
    const green = cellOf("En curso");
    expect(green).toContain('w:fill="E3F4EA"');
    expect(green).toContain('<w:color w:val="1B7F3B"/>');
    // El orden de tcPr se respeta: shd después de tcBorders y antes de tcMar.
    expect(red.indexOf("<w:shd")).toBeGreaterThan(red.indexOf("</w:tcBorders>"));
    expect(red.indexOf("<w:shd")).toBeLessThan(red.indexOf("<w:tcMar>"));
  });

  it("muestra los descartados en la Tabla 1 y en el resumen", async () => {
    const withDropped = buildPortfolioReport(
      "DEL DES 2026",
      [
        ...PROJECTS,
        proj({
          gid: "d1",
          name: "MX-26-DS-009: RECEPCIÓN DX",
          parentPortfolio: "MX 2026",
          completed: true,
          completed_at: "2026-10-20T18:00:00Z",
          current_status_update: { status_type: "dropped", created_at: "2026-10-20T18:00:00Z" },
        }),
      ],
      { now: NOW }
    );
    const { doc, text } = await docText(await buildInformeEjecutivo(withDropped));
    expect(text).toContain("Descartados");
    expect(text).toContain("se descartó 1 proyecto (MX-26-DS-009)");
    const body = doc.slice(doc.indexOf("<w:body>") + 8, doc.indexOf("</w:body>"));
    const t1 = splitTopLevel(body).find((x) => x.startsWith("<w:tbl") && plainText(x).includes("Finalizados fuera de"))!;
    expect((t1.match(/<w:gridCol /g) || []).length).toBe(7);
    for (const row of t1.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)!) {
      expect((row.match(/<w:tc>/g) || []).length).toBe(7);
    }
  });

  it("incluye la Gráfica 3 (nativa de Word) con los no finalizados por país", async () => {
    const { zip, doc, text } = await docText(await buildInformeEjecutivo(report));
    expect(text).toContain("Gráfica 3.");
    expect(text).toContain("Proyectos no finalizados por país");
    // Parte de la gráfica, relación y tipo de contenido.
    const chart = await zip.file("word/charts/chart1.xml")!.async("string");
    expect(chart).toContain('<c:barDir val="bar"/>');
    const rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    expect(rels).toContain('Target="charts/chart1.xml"');
    const ct = await zip.file("[Content_Types].xml")!.async("string");
    expect(ct).toContain('PartName="/word/charts/chart1.xml"');
    expect(doc).toContain('r:id="rIdChartNoFinalizados"');
    // Abiertos: Colombia 1, México 1, Perú 1 → orden de menor a mayor (empates por nombre, inverso).
    const labels = Array.from(chart.matchAll(/<c:strLit>[\s\S]*?<\/c:strLit>/g))[0][0];
    expect(labels).toContain("<c:v>Colombia</c:v>");
    expect(labels).toContain("<c:v>México</c:v>");
    expect(labels).toContain("<c:v>Perú</c:v>");
    // La gráfica va en el Anexo D, después de la tabla de abiertos (Tabla 4).
    expect(text.indexOf("Gráfica 3.")).toBeGreaterThan(text.indexOf("Tabla 4."));
    expect(text.indexOf("Gráfica 3.")).toBeGreaterThan(text.indexOf("Anexo D. Proyectos sin finalizar"));
    expect(text.indexOf("Gráfica 3.")).toBeLessThan(text.indexOf("6. REFERENCIAS"));
  });

  it("incluye las Gráficas 1 y 2: proyectos por país (barras) y participación (pastel)", async () => {
    const { zip, doc, text } = await docText(await buildInformeEjecutivo(report));
    expect(text).toContain("Gráfica 1.");
    expect(text).toContain("Proyectos por país y estado");
    expect(text).toContain("Gráfica 2.");
    expect(text).toContain("Participación de cada país en el portafolio");
    // Barras en el cuerpo (2.2); pastel en el Anexo B, con la tabla por país.
    expect(text.indexOf("Gráfica 1.")).toBeGreaterThan(text.indexOf("2.2 Proyectos por país"));
    expect(text.indexOf("Gráfica 1.")).toBeLessThan(text.indexOf("3. RIESGOS Y HALLAZGOS"));
    expect(text.indexOf("Gráfica 2.")).toBeGreaterThan(text.indexOf("Anexo B. Proyectos por país"));
    expect(text.indexOf("Gráfica 2.")).toBeLessThan(text.indexOf("Anexo C. Proyectos finalizados"));
    expect(doc).toContain('r:id="rIdChartPaisBarras"');
    expect(doc).toContain('r:id="rIdChartPaisPastel"');

    const bar = await zip.file("word/charts/chart2.xml")!.async("string");
    expect(bar).toContain('<c:grouping val="stacked"/>');
    for (const serie of ["Finalizados", "Abiertos", "Descartados"]) expect(bar).toContain(`<c:v>${serie}</c:v>`);
    const pie = await zip.file("word/charts/chart3.xml")!.async("string");
    expect(pie).toContain("<c:pieChart>");
    expect(pie).toContain('<c:showPercent val="1"/>');
    // La suma del pastel es el total del portafolio.
    const vals = Array.from(pie.matchAll(/<c:numLit>[\s\S]*?<\/c:numLit>/g))[0][0];
    const sum = Array.from(vals.matchAll(/<c:v>(\d+)<\/c:v>/g)).reduce((a, m) => a + Number(m[1]), 0);
    expect(sum).toBe(report.summary.total);

    const rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    expect(rels).toContain('Target="charts/chart2.xml"');
    expect(rels).toContain('Target="charts/chart3.xml"');
    const ct = await zip.file("[Content_Types].xml")!.async("string");
    expect(ct).toContain('PartName="/word/charts/chart3.xml"');
  });

  it("pagina el Contenido: enlaces, puntos guía y PAGEREF a marcadores en cada sección", async () => {
    const { zip, doc } = await docText(await buildInformeEjecutivo(report));
    expect(doc).not.toContain('w:name="_TocDX8"');
    for (let n = 1; n <= 7; n++) {
      expect(doc).toContain(`w:name="_TocDX${n}"`);
      expect(doc).toContain(`<w:hyperlink w:anchor="_TocDX${n}"`);
      expect(doc).toContain(`PAGEREF _TocDX${n} \\h`);
    }
    expect(doc).toContain('w:leader="dot"');
    // Los marcadores van en los títulos de sección, no en la lista del Contenido.
    const h1 = doc.match(/<w:p>(?:(?!<\/w:p>)[\s\S])*?w:name="_TocDX1"(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/)![0];
    expect(h1).toContain("1. RESUMEN EJECUTIVO");
    const settings = await zip.file("word/settings.xml")!.async("string");
    expect(settings).toContain('<w:updateFields w:val="true"/><w:compat>');
    // Es un campo TOC real (Word lo reconstruye con las páginas correctas) y
    // los PAGEREF no van marcados como "dirty" (Word los pondría todos en 1).
    expect(doc).toContain('TOC \\o "1-1" \\h \\z \\u');
    expect(doc).not.toContain('w:dirty="true"');
    expect((doc.match(/w:fldCharType="begin"/g) || []).length).toBe((doc.match(/w:fldCharType="end"/g) || []).length);
    const styles = await zip.file("word/styles.xml")!.async("string");
    expect(styles).toContain('w:styleId="TOC1"');
    // Número inicial estimado (no "#"): el Resumen ejecutivo va en la página 3.
    const first = doc.match(/PAGEREF _TocDX1 [\s\S]*?<w:t>(\d+)<\/w:t>/)!;
    expect(Number(first[1])).toBe(3);
  });

  it("formato para alta gerencia: código, firmas, semáforo, meta, comparación y riesgos", async () => {
    const pp = previousPeriod(report.month, report.monthTo);
    const previous = buildPortfolioReport("DEL DES 2026", PROJECTS, { now: NOW, month: pp.from, monthTo: pp.to });
    const { text, header } = await docText(
      await buildInformeEjecutivo(report, { elaboro: "Javier Ortega", section: "Informe de portafolio de desarrollo", previous })
    );
    // Código del documento y firmas.
    expect(header).toContain("Código: PMO-DS-2026");
    expect(text).toContain("Informe No.: PMO-DS-2026-10");
    expect(text).not.toContain("[ÁREA]");
    expect(text).not.toContain("PendientePendiente");
    expect(text).toContain("Director PMO");
    expect(text).toContain("Dirección PMO y alta gerencia");
    // Resumen ejecutivo: semáforo, meta y comparación con septiembre.
    expect(text).toMatch(/Estado general del portafolio: ● (VERDE|AMARILLO|ROJO)/);
    expect(text).toContain("meta 80%");
    expect(text).toContain("Principales riesgos");
    expect(text).toContain("Anterior (septiembre 2026)");
    expect(text).toContain("≥ 80%");
    // Estructura: cuerpo corto y el detalle en anexos, en orden.
    const order = [
      "1. RESUMEN EJECUTIVO",
      "Decisión solicitada",
      "2. RESULTADOS DEL PERIODO",
      "Tabla 1. Indicadores del portafolio",
      "3. RIESGOS Y HALLAZGOS",
      "4. CONCLUSIONES Y RECOMENDACIONES",
      "5. ANEXOS",
      "Anexo A. Alcance",
      "Anexo B. Proyectos por país",
      "Anexo C. Proyectos finalizados",
      "Anexo D. Proyectos sin finalizar",
      "6. REFERENCIAS",
      "7. CONTROL DE CAMBIOS",
    ].map((t) => text.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Riesgos con responsable; la calidad de datos aparece como riesgo.
    expect(text).toContain("Riesgo / hallazgo");
    expect(text).toContain("Responsable");
    expect(text).not.toContain("2. INTRODUCCIÓN Y ANTECEDENTES");
    // El código de implementaciones.
    expect(documentCode(report, { section: "Informe de portafolio de implementaciones" })).toBe("PMO-IMP-2026");
  });

  it("el periodo anterior se nombra con su año y sin actividad no se compara", async () => {
    // Enero–diciembre 2026 contra enero–diciembre 2025: el portafolio no tenía
    // actividad en 2025, así que no se muestra "0 en enero–diciembre".
    const year = buildPortfolioReport("DEL DES 2026", PROJECTS, { now: NOW, month: "2026-01", monthTo: "2026-12" });
    const pp = previousPeriod(year.month, year.monthTo);
    expect(pp).toEqual({ from: "2025-01", to: "2025-12" });
    const previous = buildPortfolioReport("DEL DES 2026", PROJECTS, { now: NOW, month: pp.from, monthTo: pp.to });
    const { text } = await docText(await buildInformeEjecutivo(year, { previous }));
    expect(text).not.toContain("0 en enero–diciembre");
    expect(text).not.toContain("Anterior (enero–diciembre");
    expect(text).toContain("Periodo anterior");
    expect(text).toContain("Sin dato");
  });

  it("semáforo general según la meta y los vencidos", () => {
    expect(previousPeriod("2026-11")).toEqual({ from: "2026-10", to: "2026-10" });
    expect(previousPeriod("2026-10", "2026-12")).toEqual({ from: "2026-07", to: "2026-09" });
    expect(previousPeriod("2026-01", "2026-02")).toEqual({ from: "2025-11", to: "2025-12" });
  });

  it("con un rango de meses, el periodo y los textos abarcan todo el rango", async () => {
    const ranged = buildPortfolioReport("DEL DES 2026", PROJECTS, { now: NOW, month: "2026-09", monthTo: "2026-10" });
    const buf = await buildInformeEjecutivo(ranged, { elaboro: "Javier Ortega" });
    const { text, header } = await docText(buf);
    expect(text).toContain("01/09/2026 al 31/10/2026");
    expect(text).toContain("Finalizados fuera de septiembre–octubre");
    expect(header).toContain("SEPTIEMBRE–OCTUBRE");
    expect(informeFilename(ranged)).toBe("Informe_Ejecutivo_DEL_DES_2026_2026-09_a_2026-10");
  });

  it("funciona con un portafolio vacío", async () => {
    const empty = buildPortfolioReport("Vacío", [], { now: NOW });
    const { text } = await docText(await buildInformeEjecutivo(empty));
    expect(text).toContain("No se finalizaron proyectos en octubre de 2026.");
    expect(text).toContain("No hay proyectos abiertos.");
    expect(text).toContain("Sin decisiones pendientes");
    // Sin abiertos no hay gráfica.
    expect(text).not.toContain("Gráfica 1.");
  });
});
