// Sesiones con cookie httpOnly. En la base solo se guarda el SHA-256 del token.

import { and, eq, gt } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createDb, type Database, schema } from "../db/client";
import type { AppEnv } from "../types";
import { randomToken, sha256Hex } from "./crypto";
import { ApiError } from "./errors";
import { L } from "../../shared/i18n";

const COOKIE_NAME = "sid";
const DAY_MS = 86_400_000;
const SESSION_TTL_MS = 180 * DAY_MS;
/** Si a la sesión le quedan menos de 90 días, se renueva sola. */
const RENEW_BELOW_MS = 90 * DAY_MS;

function writeCookie(c: Context, token: string, expiresAt: number) {
  setCookie(c, COOKIE_NAME, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    expires: new Date(expiresAt),
  });
}

export async function startSession(c: Context<AppEnv>, db: Database, userId: string) {
  const token = randomToken();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  await db.insert(schema.sessions).values({ id: await sha256Hex(token), userId, expiresAt, createdAt: now });
  writeCookie(c, token, expiresAt);
}

export async function endSession(c: Context<AppEnv>, db: Database) {
  const token = getCookie(c, COOKIE_NAME);
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.id, await sha256Hex(token)));
  deleteCookie(c, COOKIE_NAME, { path: "/" });
}

/** Deja la base disponible en el contexto para todas las rutas. */
export const withDb: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("db", createDb(c.env.DB));
  await next();
};

/** Prefijo de las contraseñas de aplicación (ayuda a reconocerlas si se filtran). */
export const APP_PASSWORD_PREFIX = "macros_";
/** No actualizar "último uso" más de una vez cada 10 minutos. */
const LAST_USED_EVERY_MS = 10 * 60_000;

/** Lee `Authorization: Bearer <token>` o `Basic base64(email:token)`. */
export function appPasswordFromHeader(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, value] = header.trim().split(/\s+/, 2);
  if (!value) return null;
  if (/^bearer$/i.test(scheme)) return value;
  if (/^basic$/i.test(scheme)) {
    try {
      const decoded = atob(value);
      const i = decoded.indexOf(":");
      return i >= 0 ? decoded.slice(i + 1) : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function userFromAppPassword(c: Context<AppEnv>, token: string): Promise<string | null> {
  if (!token.startsWith(APP_PASSWORD_PREFIX)) return null;
  const db = c.get("db");
  const t = schema.appPasswords;
  const [row] = await db.select().from(t).where(eq(t.tokenHash, await sha256Hex(token))).limit(1);
  if (!row) return null;
  const now = Date.now();
  if (!row.lastUsedAt || now - row.lastUsedAt > LAST_USED_EVERY_MS) {
    await db.update(t).set({ lastUsedAt: now }).where(eq(t.id, row.id));
  }
  return row.userId;
}

/** Exige una sesión válida (cookie o contraseña de aplicación) y deja `userId` en el contexto. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const appToken = appPasswordFromHeader(c.req.header("authorization"));
  if (appToken) {
    const userId = await userFromAppPassword(c, appToken);
    if (!userId) throw new ApiError(401, "unauthenticated", L("Contraseña de aplicación inválida o revocada", "Invalid or revoked app password"));
    c.set("userId", userId);
    c.set("authVia", "app_password");
    return next();
  }

  const token = getCookie(c, COOKIE_NAME);
  if (!token) throw new ApiError(401, "unauthenticated", L("Tenés que iniciar sesión", "Please sign in"));

  const db = c.get("db");
  const id = await sha256Hex(token);
  const now = Date.now();
  const [session] = await db
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.id, id), gt(schema.sessions.expiresAt, now)))
    .limit(1);
  if (!session) {
    deleteCookie(c, COOKIE_NAME, { path: "/" });
    throw new ApiError(401, "unauthenticated", L("Tu sesión expiró, volvé a entrar", "Your session expired, please sign in again"));
  }

  if (session.expiresAt - now < RENEW_BELOW_MS) {
    const expiresAt = now + SESSION_TTL_MS;
    await db.update(schema.sessions).set({ expiresAt }).where(eq(schema.sessions.id, id));
    writeCookie(c, token, expiresAt);
  }

  c.set("userId", session.userId);
  c.set("authVia", "session");
  await next();
};

/** Para acciones sensibles: no alcanza con una contraseña de aplicación. */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("authVia") !== "session") {
    throw new ApiError(403, "session_required", L("Esto solo se puede hacer desde la app", "This can only be done from the app"));
  }
  await next();
};
