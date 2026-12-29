import { NextRequest, NextResponse } from "next/server";
import { fetchProjectData, resolveProjectGid } from "@/lib/asana";
import { applyRefreshedCookie } from "@/lib/asana-auth";
import { resolveProjectAccess } from "@/lib/access";
import { buildClosureEmail } from "@/lib/closure-email";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/closure-email — Body: { projectGid | projectUrl, contactoCliente? }
 * Correo de cierre (proyectos pequeños): asunto y cuerpo listos para copiar o
 * abrir en el correo. Mismo permiso que las Actas ("generate") y filtro por país.
 */
export async function POST(req: NextRequest) {
  let body: { token?: string; projectUrl?: string; projectGid?: string; contactoCliente?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo de la petición inválido." }, { status: 400 });
  }
  const projectGid = resolveProjectGid(body);
  if (!projectGid) {
    return NextResponse.json(
      { error: "Falta el proyecto. Selecciona uno de la lista o pega su URL." },
      { status: 400 }
    );
  }
  const access = await resolveProjectAccess(req, body.token, projectGid, "generate");
  if (!access.ok) return access.response;
  // Los clientes del portal no generan documentos internos.
  if (access.user?.role === "client") {
    return NextResponse.json({ error: "Tu usuario no tiene permiso para esta acción." }, { status: 403 });
  }

  try {
    const data = await fetchProjectData(projectGid, access.auth.token);
    const email = buildClosureEmail({ data, contacto: (body.contactoCliente || "").trim().slice(0, 120) });
    return applyRefreshedCookie(NextResponse.json(email), access.auth);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error generando el correo.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
