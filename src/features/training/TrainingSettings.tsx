// Ajustes → Entrenamiento: de dónde sale el plan (Drive o .xlsx), qué hoja, y los
// parámetros del motor de sobrecarga.

import { FileUp, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { Button, Card, Field } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { parseDecimal } from "../../lib/format";
import { tr } from "../../lib/i18n";
import { type ImportResult, useRefreshPlan, useSaveTrainingSettings, useTraining, useUploadPlan } from "../../lib/training";

function importMessage(r: ImportResult) {
  if (r.skipped) return tr("El plan está al día", "The plan is up to date");
  if (!r.changed) return tr("Sin cambios en el Excel", "No changes in the spreadsheet");
  return tr("Plan actualizado (versión nueva)", "Plan updated (new version)");
}

/** Link de Drive + hoja + actualizar / importar. Sirve sin plan (pantalla vacía) y en Ajustes. */
export function PlanSourceCard() {
  const toast = useToast();
  const training = useTraining();
  const save = useSaveTrainingSettings();
  const refresh = useRefreshPlan();
  const upload = useUploadPlan();
  const fileRef = useRef<HTMLInputElement>(null);
  const settings = training.data?.settings;
  const version = training.data?.version;
  const [link, setLink] = useState<string | null>(null);
  const current = settings?.driveFileId ? `https://docs.google.com/spreadsheets/d/${settings.driveFileId}` : "";
  const value = link ?? current;

  async function connect() {
    try {
      if (link != null && link !== current) await save.mutateAsync({ driveLink: link.trim() });
      const r = await refresh.mutateAsync(false);
      setLink(null);
      toast({ message: importMessage(r) });
      if (r.warnings.length) toast({ message: r.warnings.slice(0, 2).join(" · ") });
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      const r = await upload.mutateAsync({ file, sheet: settings?.sheetName });
      toast({ message: importMessage(r) });
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <Field
        label={tr("Plan (Google Drive)", "Plan (Google Drive)")}
        placeholder="https://docs.google.com/spreadsheets/d/…"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => setLink(e.target.value)}
        hint={tr(
          "El archivo tiene que estar compartido como “cualquiera con el link puede ver”. Solo se lee.",
          "The file must be shared as “anyone with the link can view”. It's only read.",
        )}
      />
      {version && version.sheetNames.length > 1 && (
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{tr("Hoja del plan", "Plan sheet")}</span>
          <select
            value={settings?.sheetName ?? version.sheetName}
            onChange={async (e) => {
              try {
                await save.mutateAsync({ sheetName: e.target.value });
                const r = version.source === "drive" ? await refresh.mutateAsync(false) : null;
                if (r) toast({ message: importMessage(r) });
                else toast({ message: tr("Volvé a subir el .xlsx para leer esa hoja", "Upload the .xlsx again to read that sheet") });
              } catch (err) {
                toast({ message: errorMessage(err), tone: "error" });
              }
            }}
            className="h-13 w-full rounded-2xl bg-raised px-3 font-semibold outline-none"
          >
            {version.sheetNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button className="w-full" onClick={connect} loading={refresh.isPending || save.isPending} disabled={!value.trim()}>
        <RefreshCw size={18} /> {version ? tr("Actualizar plan desde Drive", "Refresh plan from Drive") : tr("Leer plan", "Read plan")}
      </Button>
      <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <Button variant="secondary" className="w-full" onClick={() => fileRef.current?.click()} loading={upload.isPending}>
        <FileUp size={18} /> {tr("Importar .xlsx", "Import .xlsx")}
      </Button>
      {version && (
        <p className="text-xs text-ink-2">
          {tr("Versión actual", "Current version")}: “{version.sheetName}” · {version.source === "drive" ? "Drive" : ".xlsx"} · {new Date(version.importedAt).toLocaleString()}
          {settings?.lastCheckedAt ? ` · ${tr("chequeado", "checked")} ${new Date(settings.lastCheckedAt).toLocaleString()}` : ""}
        </p>
      )}
    </Card>
  );
}

/** Sección completa de Ajustes. */
export function TrainingSettingsSection() {
  const training = useTraining();
  const save = useSaveTrainingSettings();
  const toast = useToast();
  const settings = training.data?.settings;
  const [inc, setInc] = useState<string | null>(null);
  const [bar, setBar] = useState<string | null>(null);

  const commit = (key: "dumbbellIncrementKg" | "barMaxKg", raw: string | null, min: number, max: number) => {
    if (raw == null) return;
    const n = parseDecimal(raw);
    if (n == null || n < min || n > max) {
      toast({ message: tr(`Tiene que estar entre ${min} y ${max}`, `Must be between ${min} and ${max}`), tone: "error" });
      return;
    }
    save.mutate({ [key]: n }, { onError: (e) => toast({ message: errorMessage(e), tone: "error" }) });
  };

  return (
    <div className="space-y-3">
      <PlanSourceCard />
      {settings && (
        <Card className="space-y-3 p-4">
          <p className="text-sm text-ink-2">
            {tr(
              "Motor de sobrecarga: si superás las reps por 3 o más, sugiere subir. Los básicos con barra suben 2,5 kg.",
              "Overload engine: if you beat the reps by 3 or more, it suggests going up. Barbell basics go up 2.5 kg.",
            )}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={tr("Subida mancuernas", "Dumbbell step")}
              inputMode="decimal"
              suffix="kg"
              value={inc ?? String(settings.dumbbellIncrementKg).replace(".", ",")}
              onChange={(e) => setInc(e.target.value)}
              onBlur={() => commit("dumbbellIncrementKg", inc, 0.5, 10)}
            />
            <Field
              label={tr("Tope de la barra", "Bar max")}
              inputMode="decimal"
              suffix="kg"
              value={bar ?? String(settings.barMaxKg).replace(".", ",")}
              onChange={(e) => setBar(e.target.value)}
              onBlur={() => commit("barMaxKg", bar, 20, 500)}
            />
          </div>
        </Card>
      )}
    </div>
  );
}
