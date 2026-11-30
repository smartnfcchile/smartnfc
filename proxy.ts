import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
import {
  PANEL_CONTEXT_HEADER, PANEL_SESSION_CHANGED, PANEL_SESSION_CHECK, PANEL_SESSION_HEADER,
  panelSessionContext,
} from "./lib/panel-session";
import { panelBootstrap, PANEL_TAB_BLOCKED, PANEL_TAB_QUERY } from "./lib/panel-tab";
import {
  PET_LAB_NOINDEX, PET_LAB_ROBOTS, petLabDashboardTarget, petLabGuardMode, petLabRoute, type PetLabRoute,
} from "./lib/pet/lab-guard";

const noStore = { "Cache-Control": "private, no-store, max-age=0" };

// Rutas que cubría el matcher anterior: solo ellas pasan por la guarda de sesión del panel.
const PANEL_PATHS = [
  /^\/(dashboard|superadmin)(\/|$)/,
  /^\/api\/(superadmin|physical-designs|local\/broadcast-exports|local\/points)(\/|$)/,
  /^\/api\/(panel-session|auth\/signout|blob\/upload|local\/brand-upload|metrics\/details|leads\/export)$/,
];

async function submittedContext(request: NextRequest) {
  const header = request.headers.get(PANEL_SESSION_HEADER);
  if (header || request.headers.has("next-action") || request.method !== "POST") return header;

  // React forms submitted before hydration use a normal document POST.
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data") &&
      !contentType.startsWith("application/x-www-form-urlencoded")) return null;
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > 2 * 1024 * 1024) return null;
  const form = await request.clone().formData().catch(() => null);
  return form?.get(PANEL_SESSION_HEADER) ?? null;
}

async function panelProxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const panel =/^\/(dashboard|superadmin)(\/|$)/.test(pathname);
  const check = pathname === PANEL_SESSION_CHECK;
  const headers = new Headers(request.headers);
  headers.delete(PANEL_CONTEXT_HEADER);

  const supplied = headers.get(PANEL_SESSION_HEADER);
  const needsBinding = panel
    ? request.method === "POST" || supplied !== null || headers.has("rsc") || request.nextUrl.searchParams.has("_rsc")
    : check || supplied !== null || headers.get("sec-fetch-dest") === "empty" ||
      pathname === "/api/local/brand-upload" ||
      (pathname === "/api/blob/upload" && headers.has("origin")) ||
      (pathname === "/api/auth/signout" && request.method === "POST");

  if (!panel && !needsBinding) return NextResponse.next();

  const secret = process.env.NEXTAUTH_SECRET;
  const token = secret ? await getToken({
    req: new NextRequest(request.url, { headers: { cookie: headers.get("cookie") ?? "" } }),
    secret,
  }) : null;
  const context = panelSessionContext(token, secret);
  if (needsBinding) {
    const expected = panel && context ? await submittedContext(request) : supplied;
    if (!context || expected !== context) {
      return new NextResponse("La sesión de este panel cambió. Vuelve a abrir el panel.", {
        status: 409,
        headers: { ...noStore, [PANEL_SESSION_CHANGED]: "1" },
      });
    }
  }

  if (check) return new NextResponse(null, { status: 204, headers: noStore });
  if (panel && !needsBinding && (request.method === "GET" || request.method === "HEAD")) {
    const documentContext = request.nextUrl.searchParams.get(PANEL_TAB_QUERY);
    if (documentContext !== null && (!context || documentContext !== context)) {
      const response = NextResponse.redirect(new URL(PANEL_TAB_BLOCKED, request.url));
      response.headers.set("Cache-Control", noStore["Cache-Control"]);
      return response;
    }
    if (context && documentContext === null) {
      return new NextResponse(panelBootstrap(context, token?.tabLoginAttempt), {
        headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "no-referrer" },
      });
    }
  }
  if (panel && context) headers.set(PANEL_CONTEXT_HEADER, context);
  return NextResponse.next({ request: { headers } });
}

// Laboratorio Pet (lib/pet/lab-guard.ts): null permite continuar; cualquier otra respuesta corta la solicitud.
async function petLabProxy(request: NextRequest, mode: "lab" | "deny") {
  const { pathname, searchParams } = request.nextUrl;
  const route: PetLabRoute = mode === "lab" ? petLabRoute(pathname, searchParams) : { kind: pathname === "/robots.txt" ? "robots" : "deny" };
  if (route.kind === "allow") return null;
  const headers = { ...noStore, "X-Robots-Tag": PET_LAB_NOINDEX };
  if (route.kind === "robots") return new NextResponse(PET_LAB_ROBOTS, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
  if (route.kind === "deny") return new NextResponse("No encontrado.", { status: 404, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });

  let to = route.kind === "redirect" ? route.to : "/login";
  if (route.kind === "dashboard") {
    const secret = process.env.NEXTAUTH_SECRET;
    const token = secret ? await getToken({
      req: new NextRequest(request.url, { headers: { cookie: request.headers.get("cookie") ?? "" } }),
      secret,
    }) : null;
    if (token) to = petLabDashboardTarget(token.role);
  }
  const response = NextResponse.redirect(new URL(to, request.url));
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}

export async function proxy(request: NextRequest) {
  const mode = petLabGuardMode();
  if (mode !== "off") {
    const guarded = await petLabProxy(request, mode);
    if (guarded) return guarded;
  }
  const response = PANEL_PATHS.some(path => path.test(request.nextUrl.pathname)) ? await panelProxy(request) : NextResponse.next();
  if (mode === "lab") response.headers.set("X-Robots-Tag", PET_LAB_NOINDEX);
  return response;
}

export const config = {
  // Todas las solicitudes salvo los recursos compilados: la guarda del laboratorio Pet debe ver cada página, API,
  // archivo de public/ e imagen optimizada. Fuera del laboratorio solo PANEL_PATHS hace trabajo (lo demás continúa).
  matcher: ["/((?!_next/static/).*)"],
};
