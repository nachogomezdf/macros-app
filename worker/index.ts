// Punto de entrada del Worker: API JSON bajo /api y cron del recordatorio.
// El resto de las rutas las sirve Cloudflare como assets de la SPA.

import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import type { ApiErrorBody } from "../shared/api";
import { ApiError } from "./lib/errors";
import { requireUser, withDb } from "./lib/session";
import { decideSite, hasSessionCookie, isNavigationRequest } from "./lib/site";
import { appPasswordRoutes } from "./routes/app-passwords";
import { authRoutes } from "./routes/auth";
import { handleMcpBody } from "./mcp/server";
import { foodRoutes } from "./routes/foods";
import { exportRoutes, labelRoutes, mealRoutes, offRoutes, pushRoutes } from "./routes/integrations";
import { dayRoutes, entryRoutes } from "./routes/log";
import { meRoutes } from "./routes/me";
import { exerciseRoutes, liftRoutes, measurementRoutes, photoRoutes } from "./routes/progress";
import { templateRoutes } from "./routes/templates";
import { trainingRoutes } from "./routes/training";
import { weightRoutes } from "./routes/weights";
import { sendDueReminders } from "./services/reminders";
import type { AppEnv } from "./types";
import { L, pick } from "../shared/i18n";
import { requestLang } from "./lib/lang";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", csrf());
app.use("*", withDb);

// Todo lo que no es /auth exige sesión.
const protectedPrefixes = [
  "/me",
  "/settings",
  "/goals",
  "/foods",
  "/days",
  "/entries",
  "/templates",
  "/weights",
  "/measurements",
  "/exercises",
  "/lifts",
  "/photos",
  "/training",
  "/label",
  "/meal",
  "/off",
  "/push",
  "/export",
  "/app-passwords",
  "/mcp",
];
for (const prefix of protectedPrefixes) {
  app.use(prefix, requireUser);
  app.use(`${prefix}/*`, requireUser);
}

app.route("/auth", authRoutes);
app.route("/", meRoutes);
app.route("/foods", foodRoutes);
app.route("/days", dayRoutes);
app.route("/entries", entryRoutes);
app.route("/templates", templateRoutes);
app.route("/weights", weightRoutes);
app.route("/measurements", measurementRoutes);
app.route("/exercises", exerciseRoutes);
app.route("/lifts", liftRoutes);
app.route("/photos", photoRoutes);
app.route("/training", trainingRoutes);
app.route("/label", labelRoutes);
app.route("/meal", mealRoutes);
app.route("/off", offRoutes);
app.route("/push", pushRoutes);
app.route("/export", exportRoutes);
app.route("/app-passwords", appPasswordRoutes);

// MCP para Claude Desktop y otros clientes (autenticado con contraseña de aplicación).
app.get("/mcp", (c) => c.json({ error: { code: "method_not_allowed", message: "Usá POST (MCP Streamable HTTP)" } }, 405, { allow: "POST" }));
app.post("/mcp", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, 400);
  }
  const authorization = c.req.header("authorization") ?? "";
  const result = await handleMcpBody(body, async (method, path, payload) => {
    const headers: Record<string, string> = { authorization, "x-lang": c.req.header("x-lang") ?? "es" };
    if (payload !== undefined) headers["content-type"] = "application/json";
    const res = await app.request(`/api${path}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) }, c.env, c.executionCtx);
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : undefined };
  });
  if (result === null) return c.body(null, 202);
  return c.json(result);
});

app.notFound((c) => c.json<ApiErrorBody>({ error: { code: "not_found", message: pick(L("Ruta inexistente", "Route not found"), requestLang(c)) } }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json<ApiErrorBody>({ error: { code: err.code, message: pick(err.text, requestLang(c)), fields: err.fields } }, err.status);
  }
  if (err instanceof HTTPException) {
    return c.json<ApiErrorBody>({ error: { code: "http_error", message: err.message } }, err.status);
  }
  console.error(
    JSON.stringify({
      message: "unhandled error",
      path: new URL(c.req.url).pathname,
      method: c.req.method,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    }),
  );
  return c.json<ApiErrorBody>({ error: { code: "internal", message: "Algo salió mal. Probá de nuevo." } }, 500);
});

const LANDING_PATHS = { es: "/landing/", en: "/landing/en/" } as const;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const decision = decideSite(
      {
        method: request.method,
        hostname: url.hostname,
        pathname: url.pathname,
        search: url.search,
        isNavigation: isNavigationRequest(request),
        hasSession: hasSessionCookie(request),
        acceptLanguage: request.headers.get("accept-language") ?? "",
      },
      { canonicalHost: String(env.CANONICAL_HOST ?? ""), landing: String(env.LANDING) === "1" },
    );
    if (decision.kind === "redirect") {
      url.hostname = decision.host;
      url.protocol = "https:";
      url.port = "";
      return Response.redirect(url.toString(), 301);
    }
    if (decision.kind === "api") return app.fetch(request, env, ctx);
    if (decision.kind === "landing") {
      const page = await env.ASSETS.fetch(new Request(new URL(LANDING_PATHS[decision.lang], url), { headers: request.headers }));
      if (page.ok) {
        // Depende de si hay sesión y del idioma del navegador: que no la guarde ningún caché compartido.
        const headers = new Headers(page.headers);
        headers.set("cache-control", "private, no-cache");
        headers.append("vary", "Cookie, Accept-Language");
        headers.set("content-language", decision.lang);
        return new Response(page.body, { status: 200, headers });
      }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendDueReminders(env, new Date(controller.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;
