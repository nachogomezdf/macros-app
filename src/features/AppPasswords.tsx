// Contraseñas de aplicación para conectar Claude Desktop (u otro cliente MCP).

import { Copy, KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AppPasswordCreated, AppPasswordDTO } from "../../shared/api";
import { useToast } from "../components/Toast";
import { Button, Card, Field, IconTile } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { locale, tr } from "../lib/i18n";

const KEY = ["app-passwords"];

function desktopConfig(password: string) {
  const url = `${window.location.origin}/api/mcp`;
  return JSON.stringify(
    {
      mcpServers: {
        macros: {
          command: "npx",
          args: ["-y", "mcp-remote@latest", url, "--header", "Authorization:${MACROS_AUTH}"],
          env: { MACROS_AUTH: `Bearer ${password}` },
        },
      },
    },
    null,
    2,
  );
}

async function copy(text: string, toast: ReturnType<typeof useToast>) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ message: tr("Copiado", "Copied") });
  } catch {
    toast({ message: tr("No se pudo copiar", "Couldn't copy"), tone: "error" });
  }
}

export function AppPasswords() {
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<AppPasswordDTO[]>("/app-passwords", signal) });
  const [name, setName] = useState("Claude Desktop");
  const [created, setCreated] = useState<AppPasswordCreated | null>(null);

  const create = useMutation({
    mutationFn: () => api.post<AppPasswordCreated>("/app-passwords", { name: name.trim() }),
    onSuccess: (p) => {
      setCreated(p);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/app-passwords/${id}`),
    onSuccess: (_, id) => {
      if (created?.id === id) setCreated(null);
      qc.invalidateQueries({ queryKey: KEY });
      toast({ message: tr("Contraseña revocada", "Password revoked") });
    },
    onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
  });

  const fmt = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm text-ink-2">
        {tr(
          "Creá una contraseña de aplicación para que Claude Desktop lea y cargue tus comidas, macros, objetivos y peso (MCP).",
          "Create an app password so Claude Desktop can read and log your meals, macros, goals and weight (MCP).",
        )}
      </p>

      {created ? (
        <div className="space-y-2 rounded-2xl bg-raised p-3">
          <p className="text-sm font-semibold">{tr("Copiala ahora: no se vuelve a mostrar.", "Copy it now: it won't be shown again.")}</p>
          <code className="block break-all rounded-xl bg-surface px-2.5 py-2 text-xs">{created.password}</code>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => copy(created.password, toast)}>
              <Copy size={17} /> {tr("Contraseña", "Password")}
            </Button>
            <Button className="flex-1" onClick={() => copy(desktopConfig(created.password), toast)}>
              <Copy size={17} /> {tr("Config", "Config")}
            </Button>
          </div>
          <p className="text-xs text-ink-2">
            {tr(
              "Pegá la config dentro de claude_desktop_config.json (Ajustes → Desarrollador → Editar config) y reiniciá Claude Desktop.",
              "Paste the config into claude_desktop_config.json (Settings → Developer → Edit config) and restart Claude Desktop.",
            )}
          </p>
          <p className="break-all text-xs text-ink-2">
            URL: {window.location.origin}/api/mcp · {tr("Encabezado", "Header")}: Authorization: Bearer …
          </p>
          <Button variant="ghost" className="w-full" onClick={() => setCreated(null)}>
            {tr("Listo", "Done")}
          </Button>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <Field label={tr("Nombre", "Name")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1" />
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!name.trim()}>
            {tr("Crear", "Create")}
          </Button>
        </div>
      )}

      {list.data && list.data.length > 0 && (
        <ul className="divide-y divide-line">
          {list.data.map((p) => (
            <li key={p.id} className="flex min-h-14 items-center gap-3">
              <IconTile color="var(--protein)">
                <KeyRound size={18} />
              </IconTile>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{p.name}</span>
                <span className="block truncate text-xs text-ink-2">
                  ···{p.hint} · {p.lastUsedAt ? tr(`usada ${fmt(p.lastUsedAt)}`, `used ${fmt(p.lastUsedAt)}`) : tr("sin usar", "never used")}
                </span>
              </span>
              <button
                type="button"
                aria-label={tr(`Revocar ${p.name}`, `Revoke ${p.name}`)}
                className="grid size-11 place-items-center rounded-xl text-critical active:bg-critical/8"
                onClick={() => {
                  if (window.confirm(tr(`¿Revocar "${p.name}"? Lo que la use deja de funcionar.`, `Revoke "${p.name}"? Anything using it stops working.`)))
                    revoke.mutate(p.id);
                }}
              >
                <Trash2 size={19} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
