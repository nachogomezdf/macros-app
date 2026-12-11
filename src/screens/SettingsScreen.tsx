// Ajustes: perfiles de objetivo (por % o por gramos), modo de pesaje y
// recordatorio, semana, tema, alimentos guardados, exportar y cerrar sesión.

import { Bell, Calculator, Check, ChevronRight, Download, LogOut, Plus, Star, Target, UtensilsCrossed } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { FoodDTO, GoalProfileDTO } from "../../shared/api";
import type { Lang } from "../../shared/i18n";
import {
  gramsFromPercents,
  KCAL_PER_GRAM,
  type MacroKey,
  type MacroPercents,
  percentsFromGrams,
  roundPercents,
} from "../../shared/nutrition";
import { MacroDot } from "../charts/MacroMeter";
import { ScreenHeader, ScreenTitle } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Card, Chip, EmptyState, Field, IconTile, SearchField, Segmented, Spinner, Toggle } from "../components/ui";
import { AppPasswords } from "../features/AppPasswords";
import { TrainingSettingsSection } from "../features/training/TrainingSettings";
import { FoodEditorSheet, Notice } from "../features/FoodEditor";
import { GoalQuiz } from "../features/GoalQuiz";
import type { AiProvider } from "../../shared/api";
import { setOwnAiKey, useOwnAiKey } from "../lib/aiKey";
import { api, errorMessage } from "../lib/api";
import { clearLocalData } from "../lib/cache";
import { disablePush, enablePush, usePushDevice } from "../lib/push";
import { CREATINE_SLOTS, slotLabel } from "../../shared/reminders";
import { setSessionFlag } from "../lib/sessionFlag";
import { addDays } from "../../shared/dates";
import { fmtG, fmtKcal, normalizeText, parseDecimal, toInputValue, weekdayLetter, weekdayLong } from "../lib/format";
import { useActivateGoal, useDeleteGoal, useFoods, useSaveGoal, useUpdateSettings, useWeights } from "../lib/queries";
import { latestEntry } from "../../shared/weight";
import { useSession } from "../lib/session";
import { locale, setLang, tr, useLang } from "../lib/i18n";
import { getThemePref, setThemePref, type ThemePref } from "../lib/theme";
import { useDesktop } from "../lib/useDesktop";

export function SettingsScreen() {
  const desktop = useDesktop();
  const { user, settings, goalProfiles } = useSession();
  const update = useUpdateSettings();
  const toast = useToast();
  const [goal, setGoal] = useState<GoalProfileDTO | "new" | null>(null);
  const [quizOpen, setQuizOpen] = useState(false);
  const [foodsOpen, setFoodsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>(getThemePref);

  const lang = useLang();
  const patch = (p: Parameters<typeof update.mutate>[0]) =>
    update.mutate(p, { onError: (e) => toast({ message: errorMessage(e), tone: "error" }) });

  return (
    <>
      <ScreenHeader eyebrow={tr("Tu cuenta", "Your account")} title={<ScreenTitle>{tr("Ajustes", "Settings")}</ScreenTitle>} />
      <div className={desktop ? "stagger columns-2 gap-6 px-4 pb-4 [&>*]:mb-6 [&>*]:break-inside-avoid" : "stagger space-y-6 px-4 pb-4"}>
        <Card className="hero-glow flex items-center gap-3.5 overflow-hidden p-4">
          <span
            aria-hidden
            className="grid size-14 shrink-0 place-items-center rounded-full bg-primary font-display text-2xl font-extrabold text-on-primary shadow-[0_8px_22px_-8px_var(--primary-glow)]"
          >
            {(user.name ?? user.email).charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-display text-xl font-bold">{user.name ?? tr("Mi cuenta", "My account")}</span>
            <span className="block truncate text-sm text-ink-2">{user.email}</span>
          </span>
        </Card>

        <Section title={tr("Objetivos", "Goals")}>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-line">
              {goalProfiles.map((p) => {
                const active = p.id === settings.activeGoalProfileId;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setGoal(p)}
                      className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors active:bg-raised/60"
                    >
                      <IconTile color={active ? "var(--accent-text)" : "var(--ink-2)"}>
                        <Target size={19} />
                      </IconTile>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 font-semibold">
                          <span className="truncate">{p.name}</span>
                          {active && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-on-accent">
                              <Check size={11} strokeWidth={3.5} /> {tr("En uso", "Active")}
                            </span>
                          )}
                        </span>
                        <span className="block text-sm text-ink-2 tabular">
                          {fmtKcal(p.kcal)} kcal · P {fmtG(p.proteinG)} · {tr("G", "F")} {fmtG(p.fatG)} · C {fmtG(p.carbsG)}
                        </span>
                      </span>
                      <ChevronRight size={20} className="text-muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={() => setGoal("new")}
              className="flex min-h-14 w-full items-center gap-3 border-t border-line px-3.5 text-left font-semibold text-accent-text transition-colors active:bg-raised/60"
            >
              <span className="grid size-9 place-items-center rounded-xl bg-accent-soft" aria-hidden>
                <Plus size={20} strokeWidth={2.5} />
              </span>
              {tr("Nuevo perfil", "New profile")}
            </button>
          </Card>
          <button
            type="button"
            onClick={() => setQuizOpen(true)}
            className="mt-3 flex w-full items-center gap-3.5 rounded-3xl border border-line bg-surface p-4 shadow-card text-left transition-colors active:bg-raised/60"
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-text" aria-hidden>
              <Calculator size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-base font-bold leading-tight">
                {tr("¿No sabés qué objetivo usar?", "Not sure which goal to use?")}
              </span>
              <span className="mt-0.5 block text-sm text-ink-2">
                {tr("Respondé 4 preguntas y calculamos tus calorías y macros.", "Answer 4 questions and we'll work out your calories and macros.")}
              </span>
            </span>
            <ChevronRight size={20} className="shrink-0 text-muted" />
          </button>
        </Section>

        <Section title={tr("Peso", "Weight")}>
          <Card className="space-y-3 p-4">
            <Segmented
              label={tr("Modo de pesaje", "Weigh-in mode")}
              value={settings.weighMode}
              onChange={(weighMode) => patch({ weighMode })}
              options={[
                { value: "free", label: tr("Cuando quiera", "Whenever") },
                { value: "daily", label: tr("Todos los días", "Every day") },
              ]}
            />
            <p className="text-sm text-ink-2">
              {settings.weighMode === "daily"
                ? tr(
                    "Se marcan los días en que no te pesaste y podés recibir un recordatorio.",
                    "Days you didn't weigh in are flagged, and you can get a reminder.",
                  )
                : tr(
                    "Registrás cuando quieras; la media semanal usa los pesajes que haya.",
                    "Log whenever you like; the weekly average uses whatever weigh-ins there are.",
                  )}
            </p>
            {settings.weighMode === "daily" && <ReminderSettings />}
          </Card>
        </Section>

        <section id="entrenamiento">
          <h2 className="mb-2 px-1.5 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Entrenamiento", "Training")}</h2>
          <TrainingSettingsSection />
        </section>

        <Section title={tr("Recordatorios", "Reminders")}>
          <div className="space-y-3">
            <CreatineReminder />
            <MeasureReminder />
          </div>
        </Section>

        <Section title={tr("General", "General")}>
          <Card className="space-y-4 p-4">
            <div>
              <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("Idioma", "Language")}</p>
              <Segmented
                label={tr("Idioma", "Language")}
                value={lang}
                onChange={(language: Lang) => {
                  // Se guarda en la cuenta y la pantalla cambia ya, sin esperar al servidor.
                  patch({ language });
                  setLang(language);
                }}
                options={[
                  { value: "es", label: "Español" },
                  { value: "en", label: "English" },
                ]}
              />
            </div>
            <div>
              <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("La semana empieza el", "Week starts on")}</p>
              <Segmented
                label={tr("Inicio de semana", "Week start")}
                value={settings.weekStartsOn}
                onChange={(weekStartsOn) => patch({ weekStartsOn })}
                options={[
                  { value: 1, label: tr("Lunes", "Monday") },
                  { value: 0, label: tr("Domingo", "Sunday") },
                ]}
              />
            </div>
            <div>
              <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("Tema (este dispositivo)", "Theme (this device)")}</p>
              <Segmented
                label={tr("Tema", "Theme")}
                value={theme}
                onChange={(t) => {
                  setTheme(t);
                  setThemePref(t);
                }}
                options={[
                  { value: "system", label: tr("Sistema", "System") },
                  { value: "light", label: tr("Claro", "Light") },
                  { value: "dark", label: tr("Oscuro", "Dark") },
                ]}
              />
            </div>
            <p className="text-sm text-ink-2">
              {tr("Zona horaria", "Time zone")}: {settings.timezone.replace(/_/g, " ")}{" "}
              {tr("(se toma del teléfono).", "(taken from the phone).")}
            </p>
          </Card>
        </Section>

        <Section title={tr("Lectura de etiquetas", "Label reading")}>
          <AiKeySettings />
        </Section>

        <Section title={tr("Conectar con Claude (MCP)", "Connect to Claude (MCP)")}>
          <AppPasswords />
        </Section>

        <Section title={tr("Datos", "Data")}>
          <Card className="overflow-hidden">
            <RowButton icon={<UtensilsCrossed size={19} />} color="var(--carbs)" onClick={() => setFoodsOpen(true)}>
              {tr("Mis alimentos", "My foods")}
            </RowButton>
            <a
              href="/api/export"
              download
              className="flex min-h-14 items-center gap-3 border-t border-line px-3.5 font-semibold transition-colors active:bg-raised/60"
            >
              <IconTile color="var(--protein)">
                <Download size={19} />
              </IconTile>
              {tr("Exportar todo (JSON)", "Export everything (JSON)")}
            </a>
          </Card>
        </Section>

        <Section title={tr("Cuenta", "Account")}>
          <Card className="overflow-hidden">
            <RowButton
              icon={<LogOut size={19} />}
              color="var(--critical)"
              onClick={async () => {
                await api.post("/auth/logout").catch(() => {});
                setSessionFlag(false);
                await clearLocalData();
                window.location.replace("/");
              }}
            >
              {tr("Cerrar sesión", "Log out")}
            </RowButton>
          </Card>
        </Section>
      </div>

      <GoalSheet goal={goal} onClose={() => setGoal(null)} />
      <QuizSheet open={quizOpen} onClose={() => setQuizOpen(false)} />
      <FoodsSheet open={foodsOpen} onClose={() => setFoodsOpen(false)} />
    </>
  );
}

/** Cupo de lecturas incluidas y API key propia (se guarda solo en este dispositivo). */
function AiKeySettings() {
  const toast = useToast();
  const { labelScanEnabled, labelFree } = useSession();
  const own = useOwnAiKey();
  const [provider, setProvider] = useState<AiProvider>(own?.provider ?? "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const included = !labelScanEnabled
    ? tr("Este servidor no incluye lecturas: hace falta tu propia API key.", "This server includes no reads: you need your own API key.")
    : labelFree.limit == null
      ? tr("Lecturas incluidas sin tope mensual en tu cuenta.", "Included reads with no monthly cap on your account.")
      : labelFree.limit === 0
        ? tr("Tu cuenta no incluye lecturas con IA: hace falta tu propia API key.", "Your account doesn't include AI reads: you need your own API key.")
      : tr(
          `Usaste ${Math.min(labelFree.used, labelFree.limit)} de ${labelFree.limit} lecturas incluidas este mes.`,
          `You used ${Math.min(labelFree.used, labelFree.limit)} of ${labelFree.limit} included reads this month.`,
        );

  function save() {
    const value = apiKey.trim();
    if (value.length < 20) {
      setError(tr("Pegá la API key completa.", "Paste the full API key."));
      return;
    }
    if (!setOwnAiKey({ provider, apiKey: value })) {
      setError(tr("Este dispositivo no permite guardar la key.", "This device won't let the key be saved."));
      return;
    }
    setApiKey("");
    setError(null);
    toast({ message: tr("API key guardada en este dispositivo", "API key saved on this device") });
  }

  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm text-ink-2">{included}</p>
      {own ? (
        <>
          <p className="font-semibold">
            {tr("Usando tu API key de", "Using your API key from")} {own.provider === "openai" ? "OpenAI" : "Claude"} ···{own.apiKey.slice(-4)}
          </p>
          <p className="text-sm text-ink-2">
            {tr(
              "Lecturas sin tope: el costo va a tu cuenta del proveedor. La key está guardada solo en este dispositivo.",
              "Unlimited reads: the cost goes to your provider account. The key is stored only on this device.",
            )}
          </p>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              setOwnAiKey(null);
              toast({ message: tr("API key quitada", "API key removed") });
            }}
          >
            {tr("Quitar mi API key", "Remove my API key")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-ink-2">
            {tr(
              "Con tu propia API key leés todas las etiquetas que quieras. Se guarda solo en este dispositivo y se usa únicamente para leer tus fotos.",
              "With your own API key you can read as many labels as you like. It's stored only on this device and used only to read your photos.",
            )}
          </p>
          <Segmented
            label={tr("Proveedor", "Provider")}
            value={provider}
            onChange={setProvider}
            options={[
              { value: "anthropic", label: "Claude" },
              { value: "openai", label: "OpenAI" },
            ]}
          />
          <Field
            label="API key"
            type="password"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={provider === "openai" ? "sk-…" : "sk-ant-…"}
            value={apiKey}
            error={error}
            onChange={(e) => {
              setApiKey(e.target.value);
              setError(null);
            }}
          />
          <Button className="w-full" onClick={save} disabled={!apiKey.trim()}>
            {tr("Guardar API key", "Save API key")}
          </Button>
        </>
      )}
    </Card>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 px-1.5 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{title}</h2>
      {children}
    </section>
  );
}

function RowButton({ icon, color, children, onClick }: { icon: ReactNode; color?: string; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-3 px-3.5 text-left font-semibold transition-colors active:bg-raised/60"
    >
      <IconTile color={color}>{icon}</IconTile>
      <span className="flex-1">{children}</span>
      <ChevronRight size={20} className="text-muted" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Recordatorio (Web Push)
// ---------------------------------------------------------------------------

/** Estado de las notificaciones de este dispositivo y cómo activarlas (lo usan todos los recordatorios). */
function PushControls({ onEnabled }: { onEnabled?: () => void }) {
  const { pushPublicKey } = useSession();
  const toast = useToast();
  const { state: push, busy } = usePushDevice();

  async function enable() {
    if (!pushPublicKey) {
      toast({ message: tr("Falta configurar las claves VAPID en el servidor.", "VAPID keys aren't configured on the server."), tone: "error" });
      return;
    }
    try {
      if (await enablePush(pushPublicKey)) {
        onEnabled?.();
        toast({ message: tr("Listo: este dispositivo recibe los recordatorios.", "Done: this device will get the reminders.") });
      }
    } catch (e) {
      toast({ message: errorMessage(e), tone: "error" });
    }
  }

  return (
    <>
      {push === "needs-install" && (
        <Notice icon={<Bell size={18} />}>
          {tr(
            "En iPhone las notificaciones llegan solo con la app instalada: Compartir → “Agregar a inicio”, y activalas desde ahí.",
            "On iPhone, notifications only work with the app installed: Share → “Add to Home Screen”, then turn them on from there.",
          )}
        </Notice>
      )}
      {push === "unsupported" && <Notice>{tr("Este navegador no soporta notificaciones.", "This browser doesn't support notifications.")}</Notice>}
      {push === "dev" && (
        <Notice>
          {tr("Las notificaciones funcionan en la app publicada (no en el modo desarrollo).", "Notifications work in the published app (not in development mode).")}
        </Notice>
      )}
      {push === "denied" && (
        <Notice>
          {tr(
            "Bloqueaste las notificaciones para esta app. Habilitalas en los ajustes del sistema.",
            "You blocked notifications for this app. Enable them in system settings.",
          )}
        </Notice>
      )}
      {push === "off" && (
        <Button variant="secondary" className="w-full" loading={busy} onClick={enable}>
          <Bell size={18} /> {tr("Activar notificaciones en este dispositivo", "Turn on notifications on this device")}
        </Button>
      )}
      {push === "on" && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() =>
              api
                .post<{ sent: number }>("/push/test")
                .then(() => toast({ message: tr("Te mandé una notificación de prueba.", "Sent you a test notification.") }))
                .catch((e) => toast({ message: errorMessage(e), tone: "error" }))
            }
          >
            {tr("Probar", "Test")}
          </Button>
          <Button variant="ghost" className="flex-1" loading={busy} onClick={() => disablePush().catch((e) => toast({ message: errorMessage(e), tone: "error" }))}>
            {tr("Desactivar aquí", "Turn off here")}
          </Button>
        </div>
      )}
    </>
  );
}

function ReminderSettings() {
  const { settings } = useSession();
  const update = useUpdateSettings();

  return (
    <div className="space-y-3 border-t border-line pt-3">
      <Toggle
        label={tr("Recordatorio diario", "Daily reminder")}
        description={tr("Solo si ese día todavía no te pesaste.", "Only if you haven't weighed in that day yet.")}
        checked={settings.reminderEnabled}
        onChange={(reminderEnabled) => update.mutate({ reminderEnabled })}
      />
      {settings.reminderEnabled && (
        <>
          <Field
            label={tr("Hora", "Time")}
            type="time"
            value={settings.reminderTime}
            onChange={(e) => e.target.value && update.mutate({ reminderTime: e.target.value })}
          />
          <PushControls onEnabled={() => !settings.reminderEnabled && update.mutate({ reminderEnabled: true })} />
        </>
      )}
    </div>
  );
}

/** Avisos de creatina a las 18:00, 22:00 y 23:50 mientras no se haya marcado ese día. */
function CreatineReminder() {
  const { settings } = useSession();
  const update = useUpdateSettings();
  const toast = useToast();
  return (
    <Card className="space-y-3 p-4">
      <Toggle
        label={tr("Recordatorio de creatina", "Creatine reminder")}
        description={tr(
          `Te aviso a las ${CREATINE_SLOTS.map(slotLabel).join(", ")} si todavía no la marcaste ese día.`,
          `A nudge at ${CREATINE_SLOTS.map(slotLabel).join(", ")} if you haven't checked it off that day.`,
        )}
        checked={settings.creatineReminder}
        onChange={(creatineReminder) => update.mutate({ creatineReminder }, { onError: (e) => toast({ message: errorMessage(e), tone: "error" }) })}
      />
      {settings.creatineReminder && (
        <>
          <p className="text-sm text-ink-2">
            {tr("Usa la hora de tu zona horaria. Si ya la marcaste, no llega ninguno.", "It uses your time zone. If you've already checked it off, none are sent.")}
          </p>
          <PushControls />
        </>
      )}
    </Card>
  );
}

/** Aviso semanal para medirse (cintura) y sacar las fotos de progreso. */
function MeasureReminder() {
  const { settings } = useSession();
  const update = useUpdateSettings();
  const toast = useToast();
  const onError = (e: unknown) => toast({ message: errorMessage(e), tone: "error" });
  // Orden de la semana según el usuario; el valor es el día (0 = domingo).
  const days = (settings.weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6]) as number[];
  return (
    <Card className="space-y-3 p-4">
      <Toggle
        label={tr("Aviso semanal de medidas", "Weekly measurements reminder")}
        description={tr("Un aviso suave, un día por semana, para medir la cintura y sacar las fotos.", "A gentle nudge once a week to measure your waist and take your photos.")}
        checked={settings.measureReminder}
        onChange={(measureReminder) => update.mutate({ measureReminder }, { onError })}
      />
      {settings.measureReminder && (
        <>
          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">{tr("Qué día", "Which day")}</p>
            <div className="flex gap-1.5" role="radiogroup" aria-label={tr("Día del aviso", "Reminder day")}>
              {days.map((d) => (
                <Chip
                  key={d}
                  active={settings.measureReminderDay === d}
                  onClick={() => update.mutate({ measureReminderDay: d }, { onError })}
                  className="min-w-0 flex-1 justify-center px-0"
                  aria-label={weekdayLong(addDays("2026-12-06", d))}
                >
                  {weekdayLetter(addDays("2026-12-06", d))}
                </Chip>
              ))}
            </div>
          </div>
          <p className="text-sm text-ink-2">
            {tr("Llega a las 10:00 de tu zona horaria. Si ya cargaste la cintura ese día, no llega.", "It arrives at 10:00 in your time zone. If you've already logged your waist that day, it doesn't.")}
          </p>
          <PushControls />
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Perfiles de objetivo
// ---------------------------------------------------------------------------

const MACROS: { key: MacroKey; pct: keyof MacroPercents; label: () => string }[] = [
  { key: "proteinG", pct: "protein", label: () => tr("Proteína", "Protein") },
  { key: "fatG", pct: "fat", label: () => tr("Grasa", "Fat") },
  { key: "carbsG", pct: "carbs", label: () => tr("Carbos", "Carbs") },
];

function QuizSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const weights = useWeights();
  const latest = weights.data ? latestEntry(weights.data) : null;
  return (
    <Sheet open={open} onClose={onClose} title={tr("Calcular objetivo", "Calculate goal")} full>
      {open && <GoalQuiz variant="sheet" initialWeightKg={latest?.weightKg} onDone={onClose} />}
    </Sheet>
  );
}

function GoalSheet({ goal, onClose }: { goal: GoalProfileDTO | "new" | null; onClose: () => void }) {
  return (
    <Sheet open={goal != null} onClose={onClose} title={goal === "new" ? tr("Nuevo perfil", "New profile") : (goal?.name ?? "")}>
      {goal && <GoalForm key={goal === "new" ? "new" : goal.id} goal={goal === "new" ? null : goal} onDone={onClose} />}
    </Sheet>
  );
}

function GoalForm({ goal, onDone }: { goal: GoalProfileDTO | null; onDone: () => void }) {
  const { settings } = useSession();
  const toast = useToast();
  const save = useSaveGoal();
  const activate = useActivateGoal();
  const remove = useDeleteGoal();
  const start = goal ?? { name: "", kcal: 2200, proteinG: 165, fatG: 73, carbsG: 220 };
  const startPct = roundPercents(percentsFromGrams(start));

  const [name, setName] = useState(start.name);
  const [kcalText, setKcalText] = useState(String(start.kcal));
  const [mode, setMode] = useState<"pct" | "g">("pct");
  const [pct, setPct] = useState({ protein: String(startPct.protein), fat: String(startPct.fat), carbs: String(startPct.carbs) });
  const [grams, setGrams] = useState({ proteinG: toInputValue(start.proteinG), fatG: toInputValue(start.fatG), carbsG: toInputValue(start.carbsG) });

  const kcal = parseDecimal(kcalText) ?? 0;
  const pctNums: MacroPercents = {
    protein: parseDecimal(pct.protein) ?? 0,
    fat: parseDecimal(pct.fat) ?? 0,
    carbs: parseDecimal(pct.carbs) ?? 0,
  };
  const pctSum = pctNums.protein + pctNums.fat + pctNums.carbs;
  const gramNums = {
    proteinG: parseDecimal(grams.proteinG) ?? 0,
    fatG: parseDecimal(grams.fatG) ?? 0,
    carbsG: parseDecimal(grams.carbsG) ?? 0,
  };
  const result = mode === "pct" ? gramsFromPercents(kcal, pctNums) : gramNums;
  const kcalFromGrams = result.proteinG * 4 + result.fatG * 9 + result.carbsG * 4;
  const shownPct = roundPercents(percentsFromGrams({ kcal, ...result }));
  const valid = name.trim() !== "" && kcal >= 500 && kcal <= 10000 && (mode === "g" || Math.abs(pctSum - 100) < 0.5);
  const active = goal?.id === settings.activeGoalProfileId;

  function switchMode(next: "pct" | "g") {
    if (next === mode) return;
    if (next === "g") {
      setGrams({ proteinG: String(result.proteinG), fatG: String(result.fatG), carbsG: String(result.carbsG) });
    } else {
      const p = roundPercents(percentsFromGrams({ kcal, ...gramNums }));
      setPct({ protein: String(p.protein), fat: String(p.fat), carbs: String(p.carbs) });
    }
    setMode(next);
  }

  function submit(andActivate: boolean) {
    if (!valid) return;
    save.mutate(
      { id: goal?.id, input: { name: name.trim(), kcal, ...result } },
      {
        onSuccess: (saved) => {
          if (andActivate && saved.id !== settings.activeGoalProfileId) activate.mutate(saved.id);
          toast({ message: andActivate
              ? tr(`Usando ${saved.name} desde hoy`, `Using ${saved.name} from today`)
              : tr("Perfil guardado", "Profile saved") });
          onDone();
        },
        onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
      },
    );
  }

  return (
    <form
      className="stagger space-y-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <Field label={tr("Nombre", "Name")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={tr("Ej.: Definición", "E.g. Cut")} />
      <Field label={tr("Calorías por día", "Calories per day")} inputMode="numeric" suffix="kcal" value={kcalText} onChange={(e) => setKcalText(e.target.value)} />
      <Segmented
        label={tr("Macros en", "Macros in")}
        value={mode}
        onChange={switchMode}
        options={[
          { value: "pct", label: tr("Porcentaje", "Percent") },
          { value: "g", label: tr("Gramos", "Grams") },
        ]}
      />
      <div className="grid grid-cols-3 gap-2">
        {MACROS.map((m) =>
          mode === "pct" ? (
            <Field
              key={m.key}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <MacroDot macro={m.key} />
                  {m.label()}
                </span>
              }
              inputMode="decimal"
              suffix="%"
              value={pct[m.pct]}
              onChange={(e) => setPct({ ...pct, [m.pct]: e.target.value })}
              hint={`${result[m.key]} g`}
            />
          ) : (
            <Field
              key={m.key}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <MacroDot macro={m.key} />
                  {m.label()}
                </span>
              }
              inputMode="decimal"
              suffix="g"
              value={grams[m.key]}
              onChange={(e) => setGrams({ ...grams, [m.key]: e.target.value })}
              hint={`${shownPct[m.pct]} % · ${fmtKcal(gramNums[m.key] * KCAL_PER_GRAM[m.key])} kcal`}
            />
          ),
        )}
      </div>
      {mode === "pct" && Math.abs(pctSum - 100) >= 0.5 && (
        <p className="text-sm text-critical">
          {tr(
            `Los porcentajes suman ${fmtG(pctSum)} %: tienen que sumar 100.`,
            `Percentages add up to ${fmtG(pctSum)}%: they must add up to 100.`,
          )}
        </p>
      )}
      {mode === "g" && Math.abs(kcalFromGrams - kcal) > 50 && (
        <Notice>
          {tr(
            `Esos gramos suman ${fmtKcal(kcalFromGrams)} kcal, no ${fmtKcal(kcal)}. Se guarda igual; el objetivo de kcal es el que pusiste arriba.`,
            `Those grams add up to ${fmtKcal(kcalFromGrams)} kcal, not ${fmtKcal(kcal)}. It saves anyway; the kcal goal is the one you entered above.`,
          )}
        </Notice>
      )}
      <div className="flex flex-col gap-2 pt-1">
        {!active && (
          <Button onClick={() => submit(true)} disabled={!valid} loading={save.isPending || activate.isPending}>
            {tr("Guardar y usar desde hoy", "Save and use from today")}
          </Button>
        )}
        <Button type="submit" variant={active ? "primary" : "secondary"} disabled={!valid} loading={save.isPending}>
          {tr("Guardar", "Save")}
        </Button>
        {goal && !active && (
          <Button
            variant="danger"
            onClick={() =>
              remove.mutate(goal.id, {
                onSuccess: () => {
                  toast({ message: tr(`Eliminaste ${goal.name}`, `Deleted ${goal.name}`) });
                  onDone();
                },
                onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
              })
            }
          >
            {tr("Eliminar perfil", "Delete profile")}
          </Button>
        )}
        {active && <p className="text-center text-xs text-ink-2">
            {tr(
              "Los cambios rigen desde hoy; los días anteriores mantienen su objetivo.",
              "Changes apply from today; earlier days keep their goal.",
            )}
          </p>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Alimentos guardados
// ---------------------------------------------------------------------------

function FoodsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const foods = useFoods();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<FoodDTO | null>(null);
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const list = [...(foods.data ?? [])]
    .filter((f) => tokens.every((t) => normalizeText(`${f.name} ${f.brand ?? ""}`).includes(t)))
    .sort((a, b) => a.name.localeCompare(b.name, locale()));

  return (
    <>
      <Sheet open={open} onClose={onClose} title={tr("Mis alimentos", "My foods")} full>
        <SearchField
          className="mb-3"
          aria-label={tr("Buscar", "Search")}
          placeholder={tr("Buscar", "Search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {foods.isPending ? (
          <Spinner />
        ) : list.length === 0 ? (
          <EmptyState title={tr("No hay alimentos", "No foods")}>{tr("Se crean desde Comidas → Agregar.", "Create them from Meals → Add.")}</EmptyState>
        ) : (
          <ul className="-mx-4 divide-y divide-line">
            {list.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setEditing(f)} className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors active:bg-raised/60">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-semibold">
                      {f.favorite && <Star size={14} className="shrink-0 fill-current text-warning" aria-label={tr("Favorito", "Favorite")} />}
                      <span className="truncate">{f.name}</span>
                    </span>
                    <span className="block truncate text-sm text-ink-2 tabular">
                      {f.brand ? `${f.brand} · ` : ""}
                      {fmtKcal(f.kcal)} kcal {f.basis === "100g" ? "/100 g" : tr("/porción", "/serving")} · P {fmtG(f.proteinG)} · {tr("G", "F")} {fmtG(f.fatG)} · C{" "}
                      {fmtG(f.carbsG)}
                    </span>
                  </span>
                  <ChevronRight size={20} className="text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
      <FoodEditorSheet open={editing != null} onClose={() => setEditing(null)} initial={editing ? { food: editing } : null} />
    </>
  );
}
