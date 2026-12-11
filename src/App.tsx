import { useQueryClient } from "@tanstack/react-query";
import { ChartPie, Dumbbell, Plus, Scale, Settings, UtensilsCrossed } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { type AroundNavHandler, Link, Redirect, Route, Router, Switch, useLocation } from "wouter";
import { isValidTimeZone } from "../shared/dates";
import { isLang } from "../shared/i18n";
import { ToastProvider } from "./components/Toast";
import { Button, Spinner } from "./components/ui";
import { errorMessage, isUnauthorized } from "./lib/api";
import { loadGenericFoods, namesVersion, subscribeNames } from "./lib/dataNames";
import { haptic } from "./lib/haptics";
import { runPrimaryAction } from "./lib/primaryAction";
import { getLang, setLang, tr, useLang } from "./lib/i18n";
import { keys, useMeQuery, useUpdateSettings } from "./lib/queries";
import { SessionProvider, useSession } from "./lib/session";
import { AuthScreen } from "./screens/AuthScreen";
import { MealsScreen } from "./screens/MealsScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { ProgressScreen } from "./screens/ProgressScreen";
import { TrainingScreen, TrainingSessionScreen } from "./screens/TrainingScreen";
import { setSessionFlag } from "./lib/sessionFlag";
import { useDesktop } from "./lib/useDesktop";

export function App() {
  const me = useMeQuery();
  const qc = useQueryClient();
  const lang = useLang();
  // Nombres conocidos (alimentos de la base, objetivos iniciales) en el idioma elegido.
  const names = useSyncExternalStore(subscribeNames, namesVersion);
  useEffect(() => {
    void loadGenericFoods().catch(() => {});
  }, []);
  // El idioma de la cuenta manda (si se cambió en otro dispositivo), pero solo
  // el recién traído del servidor: la copia guardada puede ser anterior al cambio.
  const accountLang = me.isFetchedAfterMount ? me.data?.settings.language : undefined;
  useLayoutEffect(() => {
    if (isLang(accountLang) && accountLang !== getLang()) setLang(accountLang);
  }, [accountLang]);

  const desktop = useDesktop();

  // El service worker usa este dato para decidir qué mostrar en "/".
  // "Sin sesión" manda: puede quedar una copia guardada de los datos aunque la sesión haya vencido.
  const loggedOut = me.isError && isUnauthorized(me.error);
  const loggedIn = !loggedOut && me.data != null;
  useEffect(() => {
    if (loggedOut) setSessionFlag(false);
    else if (loggedIn) setSessionFlag(true);
  }, [loggedIn, loggedOut]);

  if (me.isError && isUnauthorized(me.error)) return <AuthScreen />;
  if (!me.data) {
    if (me.isError)
      return (
        <div className="grid min-h-dvh place-items-center p-6 text-center">
          <div>
            <p className="mb-4 text-ink-2">{errorMessage(me.error)}</p>
            <Button onClick={() => qc.invalidateQueries({ queryKey: keys.me })}>{tr("Reintentar", "Retry")}</Button>
          </div>
        </div>
      );
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    );
  }

  // Al cambiar de idioma se vuelve a montar todo, así ningún texto queda viejo.
  return (
    <Fragment key={`${lang}-${names}`}>
      <SessionProvider me={me.data}>
        <ToastProvider>
          {/* Cuenta nueva: antes de usar la app se calculan los objetivos con el quiz. */}
          {me.data.goalProfiles.length === 0 ? (
            <OnboardingScreen />
          ) : (
            <Router aroundNav={aroundNav}>
              <TimezoneSync />
              {desktop ? (
                // Computadora: menú fijo a la izquierda y contenido ancho.
                <div className="min-h-dvh pl-64">
                  <Sidebar />
                  <main className="mx-auto max-w-5xl px-4 pb-12">{routes}</main>
                </div>
              ) : (
                <div className="mx-auto min-h-dvh max-w-lg">
                  <main className="pb-[calc(var(--dock-gap)+var(--dock-h)+2rem)]">{routes}</main>
                  <Dock />
                </div>
              )}
            </Router>
          )}
        </ToastProvider>
      </SessionProvider>
    </Fragment>
  );
}

const routes = (
  <Switch>
    <Route path="/" component={MealsScreen} />
    <Route path="/resumen" component={SummaryScreen} />
    <Route path="/peso" component={ProgressScreen} />
    <Route path="/entreno/sesion/:id" component={TrainingSessionScreen} />
    <Route path="/entreno" component={TrainingScreen} />
    <Route path="/ajustes" component={SettingsScreen} />
    <Route>
      <Redirect to="/" />
    </Route>
  </Switch>
);

const TAB_ORDER = ["/", "/resumen", "/entreno", "/peso", "/ajustes"];
const tabIndex = (path: string) => {
  const clean = path.split("?")[0];
  const i = TAB_ORDER.findIndex((t) => (t === "/" ? clean === "/" : clean.startsWith(t)));
  return i < 0 ? 0 : i;
};

/**
 * Cambio de sección con la View Transitions API: el contenido se desliza hacia
 * el lado de la pestaña y la tarjeta del día se transforma en el anillo del
 * resumen. Donde no existe la API, navega como siempre.
 */
const aroundNav: AroundNavHandler = (navigate, to, options) => {
  const from = tabIndex(window.location.pathname);
  const next = tabIndex(String(to));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || reduced || from === next) {
    navigate(to, options);
    return;
  }
  document.documentElement.style.setProperty("--nav-dir", next > from ? "1" : "-1");
  const transition = document.startViewTransition(() => {
    flushSync(() => navigate(to, options));
    window.scrollTo(0, 0);
  });
  // Si otra navegación la interrumpe, el navegador rechaza estas promesas: no es un error.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {});
};

/** Si el teléfono cambia de zona horaria (viaje), se actualiza sola. */
function TimezoneSync() {
  const { settings } = useSession();
  const update = useUpdateSettings();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (device && device !== settings.timezone && isValidTimeZone(device)) {
      done.current = true;
      update.mutate({ timezone: device });
    }
  }, [settings.timezone, update]);
  return null;
}

const TABS: { href: string; label: () => string; icon: ReactNode }[] = [
  { href: "/", label: () => tr("Comidas", "Meals"), icon: <UtensilsCrossed size={22} strokeWidth={2.2} /> },
  { href: "/resumen", label: () => tr("Resumen", "Summary"), icon: <ChartPie size={22} strokeWidth={2.2} /> },
  { href: "/entreno", label: () => tr("Entreno", "Training"), icon: <Dumbbell size={22} strokeWidth={2.2} /> },
  { href: "/peso", label: () => tr("Progreso", "Progress"), icon: <Scale size={22} strokeWidth={2.2} /> },
  { href: "/ajustes", label: () => tr("Ajustes", "Settings"), icon: <Settings size={22} strokeWidth={2.2} /> },
];

/** Menú lateral de la versión de escritorio: mismas secciones y misma acción principal que la barra. */
function Sidebar() {
  const [location, navigate] = useLocation();
  const active = tabIndex(location);
  const { user } = useSession();
  const weight = location.startsWith("/peso");
  const training = location.startsWith("/entreno");
  return (
    <aside className="vt-dock fixed inset-y-0 left-0 z-30 flex w-64 flex-col gap-6 border-r border-line px-4 py-6">
      <Link href="/" className="flex items-center gap-3 px-2">
        <img src="/favicon.svg" alt="" className="size-9 rounded-xl" />
        <span className="font-display text-xl font-extrabold tracking-tight">Macros</span>
      </Link>
      <button
        type="button"
        onClick={() => {
          if (!runPrimaryAction()) navigate("/?agregar=1");
        }}
        className="press inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary px-4 font-semibold text-on-primary"
      >
        <Plus size={20} strokeWidth={2.6} />
        {training ? tr("Entrenar", "Train") : weight ? tr("Registrar", "Log") : tr("Agregar comida", "Add food")}
      </button>
      <nav aria-label={tr("Secciones", "Sections")}>
        <ul className="space-y-1">
          {TABS.map((tab, i) => {
            const on = i === active;
            return (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  aria-current={on ? "page" : undefined}
                  className={`flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold transition-colors duration-200 ${
                    on ? "bg-accent-soft text-accent-text" : "text-ink-2 hover:bg-raised hover:text-ink"
                  }`}
                >
                  {tab.icon}
                  {tab.label()}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="mt-auto truncate px-2 text-sm text-ink-2">{user.name || user.email}</p>
    </aside>
  );
}

/**
 * Barra flotante: las cinco secciones en una cápsula de vidrio, con un indicador
 * que se desliza con resorte, y al lado el botón principal (+), al alcance del pulgar.
 */
function Dock() {
  const [location, navigate] = useLocation();
  const active = tabIndex(location);
  const [burst, setBurst] = useState(false);
  return (
    <>
      <div className="dock-fade" aria-hidden />
      <div className="vt-dock fixed inset-x-0 z-30 mx-auto flex max-w-lg items-center gap-2.5 px-3" style={{ bottom: "var(--dock-gap)" }}>
        <nav aria-label={tr("Secciones", "Sections")} className="glass relative min-w-0 flex-1 rounded-full p-1">
          <span
            aria-hidden
            className="tab-thumb absolute inset-y-1 left-1 rounded-full bg-accent-soft"
            style={{ width: "calc((100% - 0.5rem) / 5)", translate: `${active * 100}% 0` }}
          />
          <ul className="relative grid grid-cols-5">
            {TABS.map((tab, i) => {
              const on = i === active;
              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    aria-current={on ? "page" : undefined}
                    onClick={() => !on && haptic()}
                    className={`press-deep flex h-14 flex-col items-center justify-center gap-0.5 rounded-full text-[10.5px] font-semibold tracking-wide transition-colors duration-300 ${
                      on ? "text-accent-text" : "text-ink-2"
                    }`}
                  >
                    <span className={`transition-transform duration-500 ease-bouncy ${on ? "-translate-y-px scale-110" : ""}`}>{tab.icon}</span>
                    {tab.label()}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <button
          type="button"
          aria-label={location.startsWith("/entreno") ? tr("Entrenar", "Train") : location.startsWith("/peso") ? tr("Registrar", "Log") : tr("Agregar comida", "Add food")}
          data-burst={burst ? "1" : undefined}
          onAnimationEnd={() => setBurst(false)}
          onClick={() => {
            haptic();
            setBurst(true);
            if (!runPrimaryAction()) navigate("/?agregar=1");
          }}
          className="fab press-deep relative grid size-16 shrink-0 place-items-center rounded-full"
        >
          <Plus size={30} strokeWidth={2.6} />
        </button>
      </div>
    </>
  );
}
