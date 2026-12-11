import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { type AuthConfigResponse, type CheckoutStatusResponse, loginSchema, signupSchema } from "../../shared/api";
import { type Database, schema } from "../db/client";
import { DUMMY_PASSWORD_HASH, hashPassword, secretsEqual, verifyPassword } from "../lib/crypto";
import { DEFAULT_TIMEZONE } from "../lib/defaults";
import { ApiError } from "../lib/errors";
import { loadMe } from "../lib/me";
import { endSession, startSession } from "../lib/session";
import { validate } from "../lib/validate";
import { type CheckoutSession, fetchPaidCheckout } from "../services/stripe";
import type { AppEnv } from "../types";
import { L } from "../../shared/i18n";
import { requestLang } from "../lib/lang";

const ATTEMPT_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;

async function assertNotLocked(db: Database, key: string) {
  const [row] = await db.select().from(schema.loginAttempts).where(eq(schema.loginAttempts.key, key)).limit(1);
  if (row && Date.now() - row.windowStart < ATTEMPT_WINDOW_MS && row.failures >= MAX_FAILURES) {
    throw new ApiError(429, "too_many_attempts", L("Demasiados intentos. Probá de nuevo en 15 minutos.", "Too many attempts. Try again in 15 minutes."));
  }
}

async function registerFailure(db: Database, key: string) {
  const now = Date.now();
  const expired = sql`${now} - ${schema.loginAttempts.windowStart} > ${ATTEMPT_WINDOW_MS}`;
  await db
    .insert(schema.loginAttempts)
    .values({ key, failures: 1, windowStart: now })
    .onConflictDoUpdate({
      target: schema.loginAttempts.key,
      set: {
        failures: sql`CASE WHEN ${expired} THEN 1 ELSE ${schema.loginAttempts.failures} + 1 END`,
        windowStart: sql`CASE WHEN ${expired} THEN ${now} ELSE ${schema.loginAttempts.windowStart} END`,
      },
    });
}

const purchaseUsed = () =>
  new ApiError(409, "purchase_used", L("Esa compra ya se usó para crear una cuenta. Entrá con tu email y contraseña.", "That purchase was already used to create an account. Log in with your email and password."));

export const authRoutes = new Hono<AppEnv>()
  // Datos públicos para la pantalla de entrada.
  .get("/config", (c) => c.json<AuthConfigResponse>({ buyUrl: c.env.STRIPE_SECRET_KEY && c.env.STRIPE_PAYMENT_LINK_URL ? c.env.STRIPE_PAYMENT_LINK_URL : null }))

  // Al volver del pago: ¿la compra es válida y sigue sin usar?
  .get("/checkout/:id", async (c) => {
    const session = await fetchPaidCheckout(c.env, c.req.param("id"));
    if (!session) return c.json<CheckoutStatusResponse>({ state: "invalid", email: null });
    const [used] = await c.get("db").select({ id: schema.purchases.id }).from(schema.purchases).where(eq(schema.purchases.id, session.id)).limit(1);
    return c.json<CheckoutStatusResponse>({ state: used ? "used" : "paid", email: used ? null : (session.customer_details?.email ?? null) });
  })

  .post("/signup", validate("json", signupSchema), async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");

    // Dos puertas de entrada: una compra confirmada en Stripe, o el código de alta del servidor.
    let checkout: CheckoutSession | null = null;
    if (body.checkoutSession != null) {
      checkout = await fetchPaidCheckout(c.env, body.checkoutSession);
      if (!checkout) {
        throw new ApiError(403, "bad_purchase", L("No encontramos un pago válido para crear la cuenta.", "We couldn't find a valid payment to create the account."));
      }
      const [used] = await db.select({ id: schema.purchases.id }).from(schema.purchases).where(eq(schema.purchases.id, checkout.id)).limit(1);
      if (used) throw purchaseUsed();
    } else {
      const expectedCode = c.env.SIGNUP_CODE;
      if (!expectedCode) throw new ApiError(403, "signup_closed", L("Las altas de cuentas están cerradas.", "Sign-ups are closed."));
      if (!(await secretsEqual(body.signupCode ?? "", expectedCode))) {
        throw new ApiError(403, "bad_signup_code", L("El código de alta no es válido.", "The sign-up code is not valid."), {
          signupCode: "Código incorrecto",
        });
      }
    }

    const email = body.email.toLowerCase();
    const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
    if (existing) {
      throw new ApiError(409, "email_taken", L("Ya existe una cuenta con ese email.", "An account with that email already exists."), { email: "Ya registrado" });
    }

    const now = Date.now();
    const userId = crypto.randomUUID();
    const timezone = body.timezone ?? DEFAULT_TIMEZONE;
    const passwordHash = await hashPassword(body.password);
    // La compra va en el mismo lote: si otra alta ya la usó, falla todo y no queda una cuenta a medias.
    const purchase = checkout
      ? [
          db.insert(schema.purchases).values({
            id: checkout.id,
            userId,
            email: checkout.customer_details?.email?.toLowerCase() ?? null,
            amountTotal: checkout.amount_total ?? null,
            currency: checkout.currency ?? null,
            createdAt: now,
          }),
        ]
      : [];
    try {
      // Sin objetivos: la app los pide con un quiz en la primera entrada.
      await db.batch([
        db.insert(schema.users).values({ id: userId, email, passwordHash, name: body.name, createdAt: now, updatedAt: now }),
        db.insert(schema.userSettings).values({
          userId,
          timezone,
          weekStartsOn: 1,
          activeGoalProfileId: null,
          language: requestLang(c),
          updatedAt: now,
        }),
        ...purchase,
      ]);
    } catch (error) {
      if (checkout) {
        const [used] = await db.select({ id: schema.purchases.id }).from(schema.purchases).where(eq(schema.purchases.id, checkout.id)).limit(1);
        if (used) throw purchaseUsed();
      }
      throw error;
    }

    await startSession(c, db, userId);
    return c.json(await loadMe(c, userId), 201);
  })

  .post("/login", validate("json", loginSchema), async (c) => {
    const { email: rawEmail, password } = c.req.valid("json");
    const db = c.get("db");
    const email = rawEmail.toLowerCase();

    await assertNotLocked(db, email);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
    const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !valid) {
      await registerFailure(db, email);
      throw new ApiError(401, "invalid_credentials", L("Email o contraseña incorrectos.", "Wrong email or password."));
    }

    await db.delete(schema.loginAttempts).where(eq(schema.loginAttempts.key, email));
    await startSession(c, db, user.id);
    return c.json(await loadMe(c, user.id));
  })

  .post("/logout", async (c) => {
    await endSession(c, c.get("db"));
    return c.body(null, 204);
  });
