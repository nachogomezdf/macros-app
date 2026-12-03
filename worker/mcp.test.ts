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
      { weekStart: "2026-11-30", averageKg: 79.5, weighIns: 2 },
      { weekStart: "2026-12-07", averageKg: 78, weighIns: 1 },
    ]);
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
