import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { signupSchema } from "../shared/api";
import { L, pick } from "../shared/i18n";
import { ApiError, badRequest } from "./lib/errors";
import { requestLang } from "./lib/lang";
import { validate } from "./lib/validate";
import { base64UrlDecode, base64UrlEncode, hashPassword, secretsEqual, verifyPassword } from "./lib/crypto";
import { goalForDate } from "./lib/goals";
import { createVapidJwt } from "./services/push";
import { creatineReminderDue, measureReminderDue, reminderDue } from "./services/reminders";

describe("contraseñas", () => {
  it("hashea y verifica con PBKDF2", async () => {
    const stored = await hashPassword("una-clave-larga");
    expect(stored.startsWith("pbkdf2_sha256$100000$")).toBe(true);
    expect(await verifyPassword("una-clave-larga", stored)).toBe(true);
    expect(await verifyPassword("otra-clave", stored)).toBe(false);
    expect(await verifyPassword("x", "basura")).toBe(false);
  });

  it("compara secretos", async () => {
    expect(await secretsEqual("abc", "abc")).toBe(true);
    expect(await secretsEqual("abc", "abcd")).toBe(false);
  });
});

describe("VAPID", () => {
  it("firma un JWT ES256 verificable con la clave pública", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const config = { publicKey: base64UrlEncode(publicRaw), privateKey: jwk.d!, subject: "https://example.com" };

    const jwt = await createVapidJwt(config, "https://web.push.apple.com", Date.UTC(2026, 10, 26));
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(header)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(claims)))).toMatchObject({
      aud: "https://web.push.apple.com",
      sub: "https://example.com",
    });
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pair.publicKey,
      base64UrlDecode(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(valid).toBe(true);
  });
});

describe("recordatorio diario", () => {
  const base = {
    weighMode: "daily" as const,
    reminderEnabled: true,
    reminderTime: "08:00",
    reminderLastSentDate: null,
    timezone: "America/Argentina/Buenos_Aires",
  };

  it("se manda a partir de la hora elegida, en la zona del usuario", () => {
    expect(reminderDue(base, new Date("2026-11-27T10:50:00Z"))).toBeNull(); // 07:50 en BA
    expect(reminderDue(base, new Date("2026-11-27T11:00:00Z"))).toBe("2026-11-27"); // 08:00
    expect(reminderDue(base, new Date("2026-11-27T13:59:00Z"))).toBe("2026-11-27"); // 10:59
    expect(reminderDue(base, new Date("2026-11-27T14:00:00Z"))).toBeNull(); // pasó la ventana
  });

  it("no repite el mismo día ni avisa en modo libre", () => {
    expect(reminderDue({ ...base, reminderLastSentDate: "2026-11-27" }, new Date("2026-11-27T11:30:00Z"))).toBeNull();
    expect(reminderDue({ ...base, weighMode: "free" }, new Date("2026-11-27T11:30:00Z"))).toBeNull();
    expect(reminderDue({ ...base, reminderEnabled: false }, new Date("2026-11-27T11:30:00Z"))).toBeNull();
  });
});

describe("objetivo por día", () => {
  const row = (effectiveDate: string, name: string, kcal: number) => ({
    userId: "u",
    effectiveDate,
    profileId: name,
    profileName: name,
    kcal,
    proteinG: 0,
    fatG: 0,
    carbsG: 0,
  });
  const history = [row("2026-11-26", "Mantenimiento", 2500), row("2026-12-15", "Definición", 2200)];

  it("usa el objetivo que regía ese día", () => {
    expect(goalForDate(history, "2026-11-20").profileName).toBe("Mantenimiento"); // antes del primero
    expect(goalForDate(history, "2026-12-14").kcal).toBe(2500);
    expect(goalForDate(history, "2026-12-15").kcal).toBe(2200);
    expect(goalForDate(history, "2027-01-10").profileName).toBe("Definición");
    expect(goalForDate([], "2026-12-01").kcal).toBe(0);
  });
});

describe("idioma de los errores", () => {
  const app = new Hono()
    .post("/", validate("json", signupSchema), (c) => c.text("ok"))
    .onError((err, c) => c.json({ message: err instanceof ApiError ? pick(err.text, requestLang(c)) : "?" }, 400));
  const send = (lang: string) =>
    app.request("/", {
      method: "POST",
      headers: { "content-type": "application/json", "x-lang": lang },
      body: JSON.stringify({ email: "a@b.co", password: "corta", signupCode: "x" }),
    });

  it("responde en castellano o en inglés según x-lang", async () => {
    expect(((await (await send("es")).json()) as { message: string }).message).toMatch(/contraseña/);
    expect(((await (await send("en")).json()) as { message: string }).message).toMatch(/password/i);
  });

  it("los errores propios traen los dos textos", () => {
    const err = badRequest(L("Fecha inválida", "Invalid date"));
    expect(pick(err.text, "en")).toBe("Invalid date");
    expect(err.message).toBe("Fecha inválida");
  });
});

describe("recordatorio de creatina", () => {
  const base = { creatineReminder: true, creatineLastReminder: null, timezone: "America/Argentina/Buenos_Aires" };
  // Buenos Aires es UTC−3: 18:00 locales = 21:00 UTC.
  const at = (utc: string, day = 11) => creatineReminderDue(base, new Date(`2026-12-${day}T${utc}:00Z`));

  it("avisa a las 18:00, 22:00 y 23:50 locales", () => {
    expect(at("20:55")).toBeNull();
    expect(at("21:00")).toMatchObject({ slot: 0, key: "2026-12-11:0" });
    expect(at("21:05")).toMatchObject({ slot: 0 });
    expect(at("21:20")).toBeNull(); // pasó la ventana del primer turno
    // Pasada la medianoche UTC siguen siendo las noches del 11 en Buenos Aires.
    expect(at("01:00", 12)).toMatchObject({ slot: 1, today: "2026-12-11", key: "2026-12-11:1" }); // 22:00 locales
    expect(at("02:50", 12)).toMatchObject({ slot: 2, key: "2026-12-11:2" }); // 23:50 locales
    expect(at("02:55", 12)).toMatchObject({ slot: 2 });
    expect(at("03:00", 12)).toBeNull(); // 00:00 del día 12: ya no
  });

  it("no repite el mismo turno y respeta el interruptor", () => {
    const now = new Date("2026-12-11T21:00:00Z");
    expect(creatineReminderDue({ ...base, creatineLastReminder: "2026-12-11:0" }, now)).toBeNull();
    expect(creatineReminderDue({ ...base, creatineLastReminder: "2026-12-10:0" }, now)).toMatchObject({ slot: 0 });
    expect(creatineReminderDue({ ...base, creatineReminder: false }, now)).toBeNull();
  });

  it("usa la zona horaria del usuario", () => {
    const madrid = { ...base, timezone: "Europe/Madrid" };
    // 18:00 en Madrid (UTC+1 en diciembre) = 17:00 UTC
    expect(creatineReminderDue(madrid, new Date("2026-12-11T17:00:00Z"))).toMatchObject({ slot: 0 });
    expect(creatineReminderDue(madrid, new Date("2026-12-11T19:00:00Z"))).toBeNull(); // 20:00 en Madrid
  });
});

describe("recordatorio semanal de medidas", () => {
  // 11/12/2026 es viernes (5). Montevideo es UTC−3.
  const base = { measureReminder: true, measureReminderDay: 5, measureLastReminder: null as string | null, timezone: "America/Montevideo" };

  it("llega el día elegido a las 10:00 locales y no antes", () => {
    expect(measureReminderDue(base, new Date("2026-12-11T13:00:00Z"))).toBe("2026-12-11");
    expect(measureReminderDue(base, new Date("2026-12-11T12:30:00Z"))).toBeNull(); // 09:30
  });

  it("deja un margen de tres horas y después se saltea", () => {
    expect(measureReminderDue(base, new Date("2026-12-11T15:30:00Z"))).toBe("2026-12-11"); // 12:30
    expect(measureReminderDue(base, new Date("2026-12-11T16:30:00Z"))).toBeNull(); // 13:30
  });

  it("no llega otro día de la semana", () => {
    expect(measureReminderDue(base, new Date("2026-12-12T13:00:00Z"))).toBeNull();
    expect(measureReminderDue({ ...base, measureReminderDay: 0 }, new Date("2026-12-13T13:00:00Z"))).toBe("2026-12-13");
  });

  it("llega una sola vez por día y solo si está activado", () => {
    const now = new Date("2026-12-11T13:00:00Z");
    expect(measureReminderDue({ ...base, measureLastReminder: "2026-12-11" }, now)).toBeNull();
    expect(measureReminderDue({ ...base, measureLastReminder: "2026-12-04" }, now)).toBe("2026-12-11");
    expect(measureReminderDue({ ...base, measureReminder: false }, now)).toBeNull();
  });

  it("usa la zona horaria del usuario", () => {
    const madrid = { ...base, timezone: "Europe/Madrid" }; // UTC+1: 10:00 = 09:00Z
    expect(measureReminderDue(madrid, new Date("2026-12-11T09:00:00Z"))).toBe("2026-12-11");
    expect(measureReminderDue(madrid, new Date("2026-12-11T13:00:00Z"))).toBeNull();
  });
});
