/**
 * Tipos de proyecto del Manual de gestión de proyectos 2027.
 *
 *   IN  Interno · IE  Externo estándar · IH  Externo híbrido · DS  Desarrollo
 *
 * El tipo sale del código del nombre ("MX-27-IH-004: …") y, si falta, del
 * portafolio de tipo donde vive el proyecto (DEL IN / IE / IH / DES 2027).
 * Los proyectos 2026 con código IP (implementación) quedan como "IP".
 */

export type ProjectTypeCode = "IN" | "IE" | "IH" | "DS" | "IP";

export const PROJECT_TYPES: { code: Exclude<ProjectTypeCode, "IP">; label: string }[] = [
  { code: "IN", label: "Interno" },
  { code: "IE", label: "Externo estándar" },
  { code: "IH", label: "Externo híbrido" },
  { code: "DS", label: "Desarrollo" },
];

export const PROJECT_TYPE_LABELS: Record<ProjectTypeCode, string> = {
  IN: "Interno",
  IE: "Externo estándar",
  IH: "Externo híbrido",
  DS: "Desarrollo",
  IP: "Implementación (2026)",
};

export function isProjectTypeCode(v: unknown): v is ProjectTypeCode {
  return typeof v === "string" && v in PROJECT_TYPE_LABELS;
}

/** Tipo según el código del nombre: "MX-27-IE-001: …" → IE. */
export function typeFromName(name: string): ProjectTypeCode | null {
  const m = name.trim().match(/^[A-Za-z]{2}[-_ ]\d{2}[-_ ]([A-Za-z]{2})(?=[-_ ])/);
  if (!m) return null;
  const code = m[1].toUpperCase();
  return isProjectTypeCode(code) ? code : null;
}

/** Tipo según el nombre de un portafolio: "DEL IH 2027", "México IE 2027", "DEL DES 2026". */
export function typeFromPortfolioName(name: string): ProjectTypeCode | null {
  const t = ` ${name.toUpperCase()} `;
  if (/[\s_-](DES|DS)[\s_-]/.test(t)) return "DS";
  if (/[\s_-]IH[\s_-]/.test(t)) return "IH";
  if (/[\s_-]IE[\s_-]/.test(t)) return "IE";
  if (/[\s_-]IN[\s_-]/.test(t)) return "IN";
  if (/[\s_-]IMP[\s_-]/.test(t)) return "IP";
  return null;
}

/** Tipo del proyecto: primero el código del nombre, luego sus portafolios (del más cercano al raíz). */
export function projectType(name: string, portfolioPath: string[] = []): ProjectTypeCode | null {
  const fromName = typeFromName(name);
  if (fromName) return fromName;
  for (const pf of [...portfolioPath].reverse()) {
    const t = typeFromPortfolioName(pf);
    if (t) return t;
  }
  return null;
}
