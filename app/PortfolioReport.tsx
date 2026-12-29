"use client";

import { useEffect, useState } from "react";
import OpenByCountryChart from "./OpenByCountryChart";
import { GanttButton, Icon, ProgressInline, RefreshButton, SectionHeader, type AuthProps } from "./ReportBits";
import {
  MAX_PERIOD_MONTHS,
  periodProblem,
  periodWord,
  previousMonth,
  reportToPlainText,
  shortDate,
  statusLabel,
  type PortfolioReport as Report,
  type ReportProject,
} from "@/lib/portfolio-report";
import { PROJECT_TYPES } from "@/lib/project-types";

interface Props {
  /** Hay sesión OAuth (si no, se usa el token manual). */
  connected: boolean;
  /** Token manual (solo se envía si no hay sesión OAuth). */
  token: string;
  /** Notifica una acción completada (toast de la página). */
  onDone?: (message: string) => void;
  /** Título de la sección, p. ej. "Informe de portafolio de desarrollo". */
  title: string;
  /** URL del portafolio de Asana que se usa por defecto. */
  defaultPortfolioUrl: string;
  /** Clave de localStorage para recordar el portafolio de esta sección. */
  storageKey: string;
  /** Número de paso que se muestra junto al título. */
  step: number;
  /** El usuario puede descargar el Gantt de cada proyecto (no "Solo vista"). */
  canGantt?: boolean;
  /** Cambia con "Actualizar todo" del encabezado. */
  refreshTick?: number;
  /** Muestra el filtro por tipo de proyecto (portafolio global 2027). */
  typeFilter?: boolean;
}

type Format = "json" | "xlsx" | "docx";

const inputClass =
  "w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-[#1c2027] dark:text-gray-100 dark:placeholder-gray-500 rounded-md focus:outline-none focus:ring-2 focus:ring-dxnavy dark:focus:ring-dxblue focus:border-transparent text-sm";

function StatusBadge({ p }: { p: ReportProject }) {
  const bad = p.status === "off_track" || p.status === "at_risk";
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium ${
        bad
          ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
          : "bg-gray-100 text-dxgray dark:bg-gray-800 dark:text-gray-300"
      }`}
    >
      {statusLabel(p.status)}
    </span>
  );
}

/** Indicador: proyectos programados para cerrar en el mes vs cerrados a fin de mes. */
function MonthClosureCard({ report }: { report: Report }) {
  const c = report.monthClosure;
  const mes = report.monthLabel;
  const w = periodWord(report);
  const tone =
    c.pct == null
      ? { text: "text-dxgray dark:text-gray-400", bar: "bg-gray-400", label: "Sin programados" }
      : c.pct >= 80
        ? { text: "text-green-700 dark:text-green-400", bar: "bg-green-500", label: "Cumple" }
        : c.pct >= 50
          ? { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", label: "En riesgo" }
          : { text: "text-red-600 dark:text-red-400", bar: "bg-red-500", label: "No cumple" };
  const closedProgrammed = report.summary.finished - c.closedUnplanned;
  return (
    <div className="rounded-md border border-gray-200/70 bg-white p-3 dark:border-gray-700 dark:bg-[#23272f]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-dxgray dark:text-gray-400">
            Cierre del {w} · {mes}
          </p>
          <p className="text-lg font-semibold text-dxnavy dark:text-gray-100">
            {c.plannedClosed} de {c.planned}{" "}
            <span className="text-sm font-normal text-dxgray dark:text-gray-400">
              {c.planned === 1 ? "proyecto programado cerrado" : "proyectos programados cerrados"}
            </span>
          </p>
          <p className="text-[11px] text-dxgray dark:text-gray-400">
            Programados: fecha de entrega en {mes}. Cerrados: finalizados a más tardar el último día
            del {w}.
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`text-2xl font-bold tabular-nums ${tone.text}`}>
            {c.pct == null ? "—" : `${c.pct}%`}
          </p>
          <p className={`text-[11px] font-medium ${tone.text}`}>{tone.label}</p>
        </div>
      </div>
      {c.planned > 0 && (
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
          <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${c.pct ?? 0}%` }} />
        </div>
      )}
      <p className="mt-2 text-[11px] text-dxgray dark:text-gray-400">
        {report.summary.finished}{" "}
        {report.summary.finished === 1 ? "proyecto cerrado" : "proyectos cerrados"} en {mes}:{" "}
        {closedProgrammed} programado{closedProgrammed === 1 ? "" : "s"} para el {w} y{" "}
        {c.closedUnplanned} de otros meses.
      </p>
      {c.plannedNotClosed.length > 0 && (
        <details className="mt-1.5 text-[11px]">
          <summary className="cursor-pointer text-dxnavy dark:text-dxblue">
            Programados sin cerrar en el {w} ({c.plannedNotClosed.length})
          </summary>
          <ul className="mt-1 space-y-0.5 text-dxgray dark:text-gray-400">
            {c.plannedNotClosed.map((p) => (
              <li key={p.gid} className="flex flex-wrap gap-x-2">
                <span className="font-medium text-dxnavy dark:text-gray-200">{p.name}</span>
                <span>entrega {shortDate(p.dueOn)}</span>
                <span>
                  {p.completedOn ? `cerrado el ${shortDate(p.completedOn)}` : "sigue abierto"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className="rounded-md bg-white dark:bg-[#23272f] py-2 text-center">
      <div className={`text-lg font-semibold ${tone}`}>{value}</div>
      <div className="text-[11px] text-dxgray dark:text-gray-400">{label}</div>
    </div>
  );
}

interface ProjectNameProps {
  p: ReportProject;
  auth: AuthProps;
  canGantt?: boolean;
  onDone?: (message: string) => void;
  onError?: (message: string) => void;
}

/** Nombre del proyecto (enlace a Asana) con el ícono para descargar su Gantt. */
function ProjectName({ p, auth, onDone, onError, canGantt = true }: ProjectNameProps) {
  return (
    <span className="flex min-w-0 items-start gap-1.5">
      <a
        href={p.url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-dxnavy dark:text-gray-100 hover:underline"
      >
        {p.name}
      </a>
      {canGantt && <GanttButton gid={p.gid} name={p.name} auth={auth} onDone={onDone} onError={onError} />}
    </span>
  );
}

export default function PortfolioReport({
  connected,
  token,
  onDone,
  title,
  defaultPortfolioUrl,
  storageKey,
  step,
  canGantt = true,
  refreshTick = 0,
  typeFilter = false,
}: Props) {
  const [portfolio, setPortfolio] = useState(defaultPortfolioUrl);
  /** Tipo de proyecto (IN, IE, IH, DS) o "" para todos. */
  const [ptype, setPtype] = useState("");
  /** Periodo del informe: un mes (desde = hasta) o un rango de meses. */
  const [month, setMonth] = useState("");
  const [monthTo, setMonthTo] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState<Format | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  // El mes por defecto depende del reloj del navegador y el portafolio guardado
  // vive en localStorage: ambos solo se pueden leer ya montados.
  useEffect(() => {
    const prev = previousMonth();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMonth(prev);
    setMonthTo(prev);
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) setPortfolio(saved);
    } catch {
      // localStorage puede no estar disponible.
    }
  }, [storageKey]);

  function payload(format: Format) {
    const body: Record<string, string> = { portfolio: portfolio.trim(), month, format, section: title };
    if (monthTo && monthTo !== month) body.monthTo = monthTo;
    if (typeFilter && ptype) body.type = ptype;
    if (!connected && token.trim()) body.token = token.trim();
    return body;
  }

  async function run(format: Format) {
    setError(null);
    setLoading(format);
    try {
      const res = await fetch("/api/portfolio-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(format)),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(data.error || `Error ${res.status}`);
      }
      try {
        window.localStorage.setItem(storageKey, portfolio.trim());
      } catch {
        // ignore
      }

      if (format === "json") {
        const data = (await res.json()) as { report: Report };
        setReport(data.report);
        setUpdatedAt(new Date());
        return;
      }

      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const match = cd.match(/filename="?([^"]+)"?/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match ? match[1] : `Informe_${month}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onDone?.(format === "docx" ? "Informe ejecutivo descargado" : "Informe en Excel descargado");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoading(null);
    }
  }

  async function sendByEmail() {
    if (!report) return;
    const text = reportToPlainText(report);
    const subject = `Informe portafolio ${report.portfolioName} — ${report.monthLabel}`;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      // Sin permiso de portapapeles: se envía solo lo que quepa en el enlace.
    }
    // Los clientes de correo cortan los enlaces mailto largos (~2000 caracteres).
    const body =
      text.length <= 1800
        ? text
        : `${text.split("\n").slice(0, 4).join("\n")}\n\n` +
          (copied
            ? "(El informe completo está en tu portapapeles: pégalo aquí.)"
            : "(Descarga el Excel del informe y adjúntalo.)");
    window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    if (copied) onDone?.("Informe copiado al portapapeles");
  }

  const s = report?.summary;
  const nameProps = { auth: { connected, token }, onDone, onError: setError, canGantt };
  const rangeError = month && monthTo ? periodProblem(month, monthTo) : null;
  const canRun = portfolio.trim().length > 0 && month.length > 0 && !rangeError && loading === null;

  /** Atajos de periodo, contados hacia atrás desde el mes anterior. */
  function setPreset(kind: "prev" | "quarter" | "semester" | "ytd") {
    const to = previousMonth();
    const [y, m] = to.split("-").map(Number);
    const back = (n: number) => {
      const d = new Date(Date.UTC(y, m - 1 - n, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    };
    const from =
      kind === "prev" ? to : kind === "quarter" ? back(2) : kind === "semester" ? back(5) : `${y}-01`;
    setMonth(from);
    setMonthTo(to);
    setReport(null);
  }

  // "Actualizar todo" del encabezado: vuelve a generar el informe si ya está en pantalla.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (refreshTick > 0 && report) run("json");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  return (
    <section className="bg-white dark:bg-[#23272f] border border-gray-200 dark:border-gray-700 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4 fade-up fade-up-2">
      <SectionHeader
        step={step}
        title={title}
        icon={<Icon name="folder" className="h-4 w-4 text-dxgray dark:text-gray-400" />}
        action={
          <RefreshButton
            onClick={() => run("json")}
            loading={loading === "json"}
            disabled={!canRun}
            updatedAt={updatedAt}
            title="Volver a generar el informe con los datos actuales de Asana"
          />
        }
      >
        {typeFilter
          ? "Portafolio DEL GLOBAL 2027 del Manual de gestión de proyectos: pega su liga y filtra por tipo (interno, externo estándar, externo híbrido o desarrollo). Toma el tipo del código del proyecto o de su portafolio."
          : "Proyectos finalizados en el mes o rango de meses elegido y proyectos que siguen pendientes, de todos los subportafolios."}
      </SectionHeader>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3">
        <div>
          <label className="block text-sm font-medium text-dxnavy dark:text-gray-200 mb-1">
            URL del portafolio
          </label>
          <input
            type="url"
            value={portfolio}
            onChange={(e) => {
              setPortfolio(e.target.value);
              setReport(null);
            }}
            placeholder="https://app.asana.com/0/portfolio/…"
            className={inputClass}
          />
        </div>
        <div>
          <span className="block text-sm font-medium text-dxnavy dark:text-gray-200 mb-1">Periodo</span>
          <div className="flex items-center gap-2">
            <input
              type="month"
              aria-label="Desde (mes inicial)"
              title="Desde"
              value={month}
              onChange={(e) => {
                const v = e.target.value;
                setMonth(v);
                // Si el mes final queda antes del inicial, se iguala (un solo mes).
                if (!monthTo || (v && monthTo < v)) setMonthTo(v);
                setReport(null);
              }}
              className={`${inputClass} min-w-0 flex-1 sm:w-40 sm:flex-none`}
            />
            <span className="text-sm text-dxgray dark:text-gray-400">a</span>
            <input
              type="month"
              aria-label="Hasta (mes final)"
              title="Hasta"
              value={monthTo}
              min={month || undefined}
              onChange={(e) => {
                setMonthTo(e.target.value || month);
                setReport(null);
              }}
              className={`${inputClass} min-w-0 flex-1 sm:w-40 sm:flex-none`}
            />
          </div>
        </div>
      </div>
      {typeFilter && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-dxgray dark:text-gray-400">Tipo de proyecto:</span>
          {[{ code: "", label: "Todos" }, ...PROJECT_TYPES].map((t) => (
            <button
              key={t.code || "all"}
              type="button"
              aria-pressed={ptype === t.code}
              onClick={() => {
                setPtype(t.code);
                setReport(null);
              }}
              className={`rounded-full border px-2.5 py-0.5 transition ${
                ptype === t.code
                  ? "border-dxnavy bg-dxnavy text-white dark:border-dxblue dark:bg-dxblue dark:text-gray-900"
                  : "border-gray-300 text-dxnavy hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-[#2e343d]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="-mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-dxgray dark:text-gray-400">Atajos:</span>
        {(
          [
            ["prev", "Mes anterior"],
            ["quarter", "Últimos 3 meses"],
            ["semester", "Últimos 6 meses"],
            ["ytd", "Año en curso"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setPreset(k)}
            className="rounded-full border border-gray-300 px-2.5 py-0.5 text-dxnavy hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-[#2e343d]"
          >
            {label}
          </button>
        ))}
        {rangeError && <span className="text-red-600 dark:text-red-400">{rangeError}</span>}
        {!rangeError && month && monthTo && monthTo !== month && (
          <span className="text-dxgray dark:text-gray-400">
            Rango de meses (máximo {MAX_PERIOD_MONTHS}).
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => run("json")}
          disabled={!canRun}
          className="inline-flex items-center justify-center gap-2 bg-dxnavy text-white font-medium py-2.5 rounded-md hover:bg-[#08234a] transition disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <Icon name="chart" />
          {loading === "json" ? "Generando informe…" : "Generar informe"}
        </button>
        <button
          type="button"
          onClick={() => run("xlsx")}
          disabled={!canRun}
          className="inline-flex items-center justify-center gap-2 bg-white dark:bg-transparent border border-dxnavy dark:border-dxblue text-dxnavy dark:text-dxblue font-medium py-2.5 rounded-md hover:bg-dxnavy hover:text-white dark:hover:bg-dxblue dark:hover:text-gray-900 transition disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <Icon name="table" />
          {loading === "xlsx" ? "Generando Excel…" : "Descargar Excel"}
        </button>
        <button
          type="button"
          onClick={() => run("docx")}
          disabled={!canRun}
          title="Informe ejecutivo con la plantilla corporativa de Data Express"
          className="inline-flex items-center justify-center gap-2 bg-white dark:bg-transparent border border-dxnavy dark:border-dxblue text-dxnavy dark:text-dxblue font-medium py-2.5 rounded-md hover:bg-dxnavy hover:text-white dark:hover:bg-dxblue dark:hover:text-gray-900 transition disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <Icon name="doc" />
          {loading === "docx" ? "Generando Word…" : "Informe en Word"}
        </button>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {report && s && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#1c2027] p-4 space-y-4 fade-up">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-dxnavy dark:text-gray-100 leading-snug">
                {report.portfolioName} · {report.monthLabel}
              </h2>
              <p className="text-xs text-dxgray dark:text-gray-400">
                Generado el {shortDate(report.generatedOn)}
              </p>
            </div>
            <button
              type="button"
              onClick={sendByEmail}
              className="text-xs text-dxnavy dark:text-dxblue underline hover:no-underline"
            >
              Enviar por correo
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat value={s.finished} label="Finalizados" tone="text-green-700 dark:text-green-400" />
            <Stat value={s.pending} label="Pendientes" tone="text-dxnavy dark:text-gray-100" />
            <Stat value={s.overdue} label="Vencidos" tone="text-red-600 dark:text-red-400" />
            <Stat
              value={s.offTrack + s.atRisk}
              label="En riesgo / fuera"
              tone="text-amber-600 dark:text-amber-400"
            />
          </div>

          <MonthClosureCard report={report} />

          <OpenByCountryChart rows={report.byCountry} cut={shortDate(report.generatedOn)} />

          <div>
            <p className="text-[11px] uppercase tracking-widest text-dxgray dark:text-gray-400 mb-2">
              Finalizados en {report.monthLabel} ({s.finished})
            </p>
            {report.finished.length === 0 ? (
              <p className="text-xs text-dxgray dark:text-gray-400">
                No se finalizaron proyectos en este mes.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                {report.finished.map((p) => (
                  <li key={p.gid} className="py-2">
                    <div className="flex items-start justify-between gap-2">
                      <ProjectName p={p} {...nameProps} />
                      <span
                        title="Estado en Asana: proyecto marcado como completado"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-800 dark:bg-green-950 dark:text-green-300"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                          <path d="m5 12 5 5 9-10" />
                        </svg>
                        {p.state}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-dxgray dark:text-gray-400">
                      <span>{p.country}</span>
                      <span>{p.owner ?? "Sin responsable"}</span>
                      <span>
                        Cierre {shortDate(p.completedOn)} · plan {shortDate(p.dueOn)}
                      </span>
                      <ProgressInline pct={p.pct} />
                      {p.onTime !== null && (
                        <span
                          className={
                            p.onTime
                              ? "text-green-700 dark:text-green-400 font-medium"
                              : "text-red-600 dark:text-red-400 font-medium"
                          }
                        >
                          {p.onTime ? "A tiempo" : "Con retraso"}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {report.discarded.length > 0 && (
            <div>
              <p className="text-[11px] uppercase tracking-widest text-dxgray dark:text-gray-400 mb-2">
                Descartados en {report.monthLabel} ({s.discarded})
              </p>
              <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                {report.discarded.map((p) => (
                  <li key={p.gid} className="py-2">
                    <div className="flex items-start justify-between gap-2">
                      <ProjectName p={p} {...nameProps} />
                      <span
                        title="Estado en Asana: proyecto descartado"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                        {p.state}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-dxgray dark:text-gray-400">
                      <span>{p.country}</span>
                      <span>{p.owner ?? "Sin responsable"}</span>
                      <span>Descartado el {shortDate(p.discardedOn)}</span>
                      <ProgressInline pct={p.pct} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="text-[11px] uppercase tracking-widest text-dxgray dark:text-gray-400 mb-2">
              Pendientes ({s.pending})
            </p>
            {report.pending.length === 0 ? (
              <p className="text-xs text-dxgray dark:text-gray-400">No hay proyectos pendientes.</p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                {report.pending.map((p) => (
                  <li key={p.gid} className="py-2">
                    <div className="flex items-start justify-between gap-2">
                      <ProjectName p={p} {...nameProps} />
                      <div className="flex shrink-0 items-center gap-1">
                        {p.overdue && (
                          <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            VENCIDO
                          </span>
                        )}
                        <StatusBadge p={p} />
                      </div>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-dxgray dark:text-gray-400">
                      <span>{p.country}</span>
                      <span>{p.owner ?? "Sin responsable"}</span>
                      <span>Entrega {p.dueOn ? shortDate(p.dueOn) : "sin fecha"}</span>
                      <ProgressInline pct={p.pct} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
