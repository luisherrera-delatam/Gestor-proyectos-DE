"use client";

import { useState } from "react";
import { mailtoHref, type ClosureEmail } from "@/lib/closure-email";

const field =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-dxnavy dark:border-gray-600 dark:bg-[#1c2027] dark:text-gray-100 dark:focus:ring-dxblue";

/**
 * Correo de cierre listo para enviar: el PM puede ajustar el texto, copiarlo o
 * abrirlo en su correo (proyectos pequeños, según el Manual de gestión).
 */
export default function ClosureEmailDialog({ email, onClose }: { email: ClosureEmail; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(`Asunto: ${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Correo de cierre"
    >
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-[#23272f]">
        <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-700">
          <h2 className="text-base font-semibold text-dxnavy dark:text-gray-100">Correo de cierre</h2>
          <p className="mt-0.5 text-xs text-dxgray dark:text-gray-400">
            Para proyectos pequeños. Envíalo al cliente o sponsor y, con su respuesta de conformidad, adjúntala en
            Asana y marca el proyecto como completado.
          </p>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {email.warnings.length > 0 && (
            <ul className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              {email.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-dxnavy dark:text-gray-200">Para (opcional)</label>
            <input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="correo@cliente.com"
              className={field}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-dxnavy dark:text-gray-200">Asunto</label>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-dxnavy dark:text-gray-200">Mensaje</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={16} className={`${field} font-[inherit] leading-relaxed`} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 px-5 py-3 dark:border-gray-700">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-dxnavy hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-[#2e343d]"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={copy}
            className="rounded-md border border-dxnavy px-3 py-2 text-sm font-medium text-dxnavy hover:bg-dxnavy hover:text-white dark:border-dxblue dark:text-dxblue dark:hover:bg-dxblue dark:hover:text-gray-900"
          >
            {copied ? "Copiado ✓" : "Copiar texto"}
          </button>
          <a
            href={mailtoHref({ subject, body }, to.trim())}
            className="rounded-md bg-dxnavy px-3 py-2 text-sm font-medium text-white hover:bg-[#08234a] dark:bg-dxblue dark:text-gray-900"
          >
            Abrir en mi correo
          </a>
        </div>
      </div>
    </div>
  );
}
