import { describe, expect, it } from "vitest";
import { appPasswordFromHeader } from "./lib/session";
import { type CallApi, handleMcpBody, listTools } from "./mcp/server";

const me = {
  user: { name: "N", email: "n@x.com" },
  settings: { timezone: "America/Montevideo", weekStartsOn: 1, activeGoalProfileId: "g1" },
  goalProfiles: [{ id: "g1", name: "Def", kcal: 2000, proteinG: 150, fatG: 60, carbsG: 210, sortOrder: 0 }],
};

function fakeApi(routes: Record<string, unknown>): { call: CallApi; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    call: async (method, path, body) => {
      calls.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      const key = `${method} ${path.split("?")[0]}`;
      if (key in routes) return { status: 200, data: routes[key] };
      return { status: 404, data: { error: { code: "not_found", message: "No existe" } } };
    },
  };
}

const callTool = (name: string, args: unknown, call: CallApi) =>
  handleMcpBody({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, call);

describe("MCP", () => {
  it("inicializa y lista las herramientas pedidas", async () => {
    const init = (await handleMcpBody({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, fakeApi({}).call)) as any;
    expect(init.result.protocolVersion).toBe("2025-06-18");
    const names = listTools().map((t) => t.name);
    for (const n of ["get_weights", "get_daily_totals", "get_meals", "get_goals"]) expect(names).toContain(n);
    expect(listTools().find((t) => t.name === "get_daily_totals")!.inputSchema).toMatchObject({ type: "object", required: ["from", "to"] });
  });

  it("las notificaciones no tienen respuesta", async () => {
    expect(await handleMcpBody({ jsonrpc: "2.0", method: "notifications/initialized" }, fakeApi({}).call)).toBeNull();
  });

  it("get_goals devuelve el perfil activo", async () => {
    const r = (await callTool("get_goals", {}, fakeApi({ "GET /me": me }).call)) as any;
    expect(r.result.structuredContent.active.kcal).toBe(2000);
  });

  it("get_weights agrupa por semana", async () => {
    const weights = [
      { date: "2026-11-30", weightKg: 80, note: null },
      { date: "2026-12-01", weightKg: 79, note: null },
      { date: "2026-12-07", weightKg: 78, note: null },
    ];
    const r = (await callTool("get_weights", { from: "2026-11-30" }, fakeApi({ "GET /me": me, "GET /weights": weights }).call)) as any;
    expect(r.result.structuredContent.weekly).toEqual([
      { weekStart: "2026-11-30", averageKg: 79.5, weighIns: 2, excludedWeighIns: 0 },
      { weekStart: "2026-12-07", averageKg: 78, weighIns: 1, excludedWeighIns: 0 },
    ]);
  });

  it("get_weights deja afuera de la media los pesajes que no son en ayunas", async () => {
    const weights = [
      { date: "2026-11-30", weightKg: 80, note: null, fasted: true },
      { date: "2026-12-01", weightKg: 83, note: "después de comer", fasted: false },
    ];
    const r = (await callTool("get_weights", { from: "2026-11-30" }, fakeApi({ "GET /me": me, "GET /weights": weights }).call)) as any;
    expect(r.result.structuredContent.weekly).toEqual([{ weekStart: "2026-11-30", averageKg: 80, weighIns: 1, excludedWeighIns: 1 }]);
  });

  it("lista las herramientas de progreso", () => {
    const names = listTools().map((t) => t.name);
    for (const n of ["get_measurements", "get_lifts", "get_progress_summary", "log_measurement", "log_lift"]) expect(names).toContain(n);
    expect(listTools().find((t) => t.name === "get_progress_summary")!.inputSchema).toMatchObject({ type: "object" });
  });

  it("log_measurement guarda la cintura por defecto, en la fecha pedida", async () => {
    const api = fakeApi({ "GET /me": me, "PUT /measurements/2026-12-07/waist": { date: "2026-12-07", type: "waist", valueCm: 84.5 } });
    const r = (await callTool("log_measurement", { valueCm: 84.5, date: "2026-12-07" }, api.call)) as any;
    expect(r.result.isError).toBeUndefined();
    expect(api.calls.some((c) => c.startsWith("PUT /measurements/2026-12-07/waist") && c.includes('"valueCm":84.5'))).toBe(true);
  });

  it("log_measurement rechaza valores fuera de rango", async () => {
    const r = (await callTool("log_measurement", { valueCm: 5 }, fakeApi({ "GET /me": me }).call)) as any;
    expect(r.result.isError).toBe(true);
  });

  it("log_lift busca el ejercicio por parte del nombre y pasa el id", async () => {
    const exercises = [
      { id: "ex-1", name: "Press de banca", isKey: true, sortOrder: 0 },
      { id: "ex-2", name: "Sentadilla con barra", isKey: true, sortOrder: 1 },
    ];
    const api = fakeApi({ "GET /me": me, "GET /exercises": exercises, "PUT /lifts": { id: "l1", e1rmKg: 80 } });
    const r = (await callTool("log_lift", { exercise: "banca", weightKg: 60, reps: 10, date: "2026-12-07" }, api.call)) as any;
    expect(r.result.structuredContent.exercise).toBe("Press de banca");
    expect(api.calls.find((c) => c.startsWith("PUT /lifts"))).toContain('"exerciseId":"ex-1"');
  });

  it("log_lift avisa qué ejercicios hay cuando no encuentra el nombre", async () => {
    const exercises = [{ id: "ex-1", name: "Press de banca", isKey: true, sortOrder: 0 }];
    const r = (await callTool("log_lift", { exercise: "dominadas", weightKg: 10, reps: 5 }, fakeApi({ "GET /me": me, "GET /exercises": exercises }).call)) as any;
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toContain("Press de banca");
  });

  it("get_progress_summary arma el resumen con una llamada por fuente de datos", async () => {
    const api = fakeApi({
      "GET /me": me,
      "GET /weights": [],
      "GET /measurements": [],
      "GET /lifts": [],
      "GET /exercises": [],
      "GET /days": { days: [] },
      "GET /photos": { enabled: true, photos: [] },
    });
    const r = (await callTool("get_progress_summary", { weeks: 3 }, api.call)) as any;
    expect(r.result.structuredContent.weeks).toHaveLength(3);
    expect(r.result.structuredContent.weeks.at(-1).current).toBe(true);
  });

  it("add_quick_entry usa hoy si no hay fecha y valida argumentos", async () => {
    const api = fakeApi({ "GET /me": me, "POST /entries": { id: "e1" } });
    await callTool("add_quick_entry", { name: "Café", kcal: 5, proteinG: 0, fatG: 0, carbsG: 1, meal: "desayuno" }, api.call);
    expect(api.calls[1]).toMatch(/^POST \/entries .*"kind":"quick".*"date":"\d{4}-\d{2}-\d{2}"/);
    const bad = (await callTool("add_quick_entry", { name: "x", meal: "brunch" }, api.call)) as any;
    expect(bad.result.isError).toBe(true);
  });

  it("los errores de la API vuelven como isError", async () => {
    const r = (await callTool("delete_entry", { id: "nope" }, fakeApi({}).call)) as any;
    expect(r.result).toMatchObject({ isError: true, content: [{ text: "No existe" }] });
  });
});

describe("encabezado de contraseña de aplicación", () => {
  it("acepta Bearer y Basic", () => {
    expect(appPasswordFromHeader("Bearer macros_abc")).toBe("macros_abc");
    expect(appPasswordFromHeader(`Basic ${btoa("n@x.com:macros_abc")}`)).toBe("macros_abc");
    expect(appPasswordFromHeader("Basic !!!")).toBeNull();
    expect(appPasswordFromHeader(undefined)).toBeNull();
  });
});

describe("MCP: entrenamiento", () => {
  const plan = {
    sheetName: "DIC",
    phase: "DEFINICIÓN",
    title: "RUTINA",
    notes: "SOBRECARGA PROGRESIVA: …",
    legend: [],
    warnings: [],
    days: [
      {
        dayNumber: 2,
        name: "PIERNA A",
        subtitle: null,
        isCardio: false,
        optional: false,
        exercises: [
          {
            key: "d2.1",
            order: 1,
            name: "Peso muerto rumano",
            rawName: "Peso muerto rumano 70-65kg",
            muscleGroup: "Isquios",
            fontColor: null,
            restSec: [120, 180],
            optional: false,
            note: null,
            weightsKg: [70, 65],
            supersetGroup: null,
            isCardio: false,
            targets: [1, 2, 3, 4].map((week) => ({
              week,
              groups: [
                { role: "top", sets: 1, repsMin: 8, repsMax: 10, weightKg: 70 },
                { role: "backoff", sets: 2, repsMin: 10, repsMax: 12, weightKg: 65 },
              ],
              dropSet: false,
              rirMax: 3,
              rirMin: 2,
              intensityLabel: null,
              durationMin: null,
              repsNote: null,
            })),
          },
        ],
      },
    ],
  };
  const session = { id: "s1", blockId: "b1", planVersionId: null, kind: "main", dayNumber: 2, week: 1, seq: 0, plannedDate: "2026-12-12", date: null, status: "planned", startedAt: null, finishedAt: null, note: null, sets: [] };
  const state = {
    today: "2026-12-12",
    settings: {},
    version: { id: "v1", importedAt: 0, source: "drive", sheetName: "DIC", driveFileId: "x", phase: "DEFINICIÓN", title: "RUTINA", notes: null, plan },
    block: { id: "b1", planVersionId: "v1", startDate: "2026-12-12", plannedEndDate: "2027-01-06", status: "active", cycleOrder: [2] },
    cycleOrder: [2],
    sessions: [session],
    next: { session, swappedWith: null, week: 1, pace: 0 },
    week: 1,
    blockComplete: false,
    exerciseIds: { "d2.1": "e1" },
    groups: { e1: "Isquios" },
    overrides: [{ exerciseId: "e1", weightsKg: [72.5, 67.5], reason: "", sourceSessionId: null, createdAt: 0 }],
    lastByExercise: { e1: { date: "2026-12-05", sets: [{ role: "top", weightKg: 70, reps: 10, rir: 2 }] } },
    warnings: [],
    volume: [],
    proposal: null,
    proposalText: null,
    otherPlans: {},
  };

  it("lista las herramientas nuevas; solo log_set, log_session_note y refresh_plan escriben", () => {
    const tools = listTools();
    for (const n of ["get_plan", "get_next_session", "get_sessions", "get_block_progress"]) expect(tools.find((t) => t.name === n)?.annotations.readOnlyHint).toBe(true);
    for (const n of ["log_set", "log_session_note", "refresh_plan"]) expect(tools.find((t) => t.name === n)?.annotations.readOnlyHint).toBe(false);
  });

  it("get_next_session: Pierna A, semana 1, con el peso sugerido precargado", async () => {
    const r = (await callTool("get_next_session", {}, fakeApi({ "GET /training": state }).call)) as any;
    const out = r.result.structuredContent;
    expect(out).toMatchObject({ day: "DÍA 2: PIERNA A", week: 1, plannedDate: "2026-12-12", pace: "en fecha" });
    expect(out.exercises[0].sets).toEqual([
      { role: "top", weightKg: 72.5, reps: "8-10" },
      { role: "backoff", weightKg: 67.5, reps: "10-12" },
      { role: "backoff", weightKg: 67.5, reps: "10-12" },
    ]);
    expect(out.exercises[0].lastTime.sets[0].reps).toBe(10);
  });

  it("log_set manda la serie a la API", async () => {
    const api = fakeApi({ "POST /training/log-set": { sessionId: "s1" } });
    await callTool("log_set", { exercise: "rumano", weightKg: 70, reps: 9, rir: 2 }, api.call);
    expect(api.calls).toEqual(['POST /training/log-set {"exercise":"rumano","weightKg":70,"reps":9,"rir":2}']);
  });
});
