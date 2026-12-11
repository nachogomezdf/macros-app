import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { weightPutSchema } from "../../shared/api";
import { isISODate } from "../../shared/dates";
import { schema } from "../db/client";
import { badRequest, notFound } from "../lib/errors";
import { toWeight } from "../lib/mappers";
import { validate } from "../lib/validate";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";

function dateParam(value: string) {
  if (!isISODate(value)) throw badRequest(L("Fecha inválida", "Invalid date"));
  return value;
}

export const weightRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const rows = await c
      .get("db")
      .select()
      .from(schema.weightEntries)
      .where(eq(schema.weightEntries.userId, c.get("userId")))
      .orderBy(asc(schema.weightEntries.date));
    return c.json(rows.map(toWeight));
  })

  /** Un registro por día: si ya existe, se reemplaza. */
  .put("/:date", validate("json", weightPutSchema), async (c) => {
    const { weightKg, note, fasted } = c.req.valid("json");
    const date = dateParam(c.req.param("date"));
    const userId = c.get("userId");
    const now = Date.now();
    const [saved] = await c
      .get("db")
      .insert(schema.weightEntries)
      .values({ id: crypto.randomUUID(), userId, date, weightKg, note, fasted, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [schema.weightEntries.userId, schema.weightEntries.date],
        set: { weightKg, note, fasted, updatedAt: now },
      })
      .returning();
    return c.json(toWeight(saved));
  })

  .delete("/:date", async (c) => {
    const date = dateParam(c.req.param("date"));
    const deleted = await c
      .get("db")
      .delete(schema.weightEntries)
      .where(and(eq(schema.weightEntries.userId, c.get("userId")), eq(schema.weightEntries.date, date)))
      .returning({ id: schema.weightEntries.id });
    if (deleted.length === 0) throw notFound(L("Registro de peso", "Weight entry"));
    return c.body(null, 204);
  });
