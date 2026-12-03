// Contraseñas de aplicación (para el MCP de Claude Desktop y otros clientes).
// Crearlas y revocarlas exige la sesión de la app: una contraseña no crea otras.

import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { appPasswordCreateSchema, type AppPasswordDTO } from "../../shared/api";
import { schema } from "../db/client";
import { randomToken, sha256Hex } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { APP_PASSWORD_PREFIX, requireSession } from "../lib/session";
import { validate } from "../lib/validate";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

const MAX_PER_USER = 20;

const toDTO = (r: typeof schema.appPasswords.$inferSelect): AppPasswordDTO => ({
  id: r.id,
  name: r.name,
  hint: r.hint,
  lastUsedAt: r.lastUsedAt,
  createdAt: r.createdAt,
});

export const appPasswordRoutes = new Hono<AppEnv>()
  .use("*", requireSession)

  .get("/", async (c) => {
    const t = schema.appPasswords;
    const rows = await c.get("db").select().from(t).where(eq(t.userId, c.get("userId"))).orderBy(desc(t.createdAt));
    return c.json(rows.map(toDTO));
  })

  /** Devuelve la contraseña en claro una sola vez. */
  .post("/", validate("json", appPasswordCreateSchema), async (c) => {
    const { name } = c.req.valid("json");
    const db = c.get("db");
    const userId = c.get("userId");
    const t = schema.appPasswords;
    const existing = await db.select({ id: t.id }).from(t).where(eq(t.userId, userId));
    if (existing.length >= MAX_PER_USER) throw badRequest(L("Llegaste al máximo de contraseñas. Revocá alguna.", "You reached the maximum. Revoke one first."));

    const password = APP_PASSWORD_PREFIX + randomToken(24);
    const row = {
      id: crypto.randomUUID(),
      userId,
      name,
      tokenHash: await sha256Hex(password),
      hint: password.slice(-4),
      lastUsedAt: null,
      createdAt: Date.now(),
    };
    await db.insert(t).values(row);
    return c.json({ ...toDTO(row), password }, 201);
  })

  .delete("/:id", async (c) => {
    const t = schema.appPasswords;
    const deleted = await c
      .get("db")
      .delete(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.userId, c.get("userId"))))
      .returning({ id: t.id });
    if (deleted.length === 0) throw notFound(L("Contraseña", "Password"));
    return c.body(null, 204);
  });
