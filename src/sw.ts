/// <reference lib="webworker" />
// Service worker: app disponible sin conexión (precache), recordatorios de pesaje y
// creatina (push sin contenido: el texto vive acá) y apertura al tocar la notificación.

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

self.skipWaiting();
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Sin "directoryIndex": si no, "/" se respondería siempre con el index.html guardado
// y nunca llegaría a la ruta de navegación de más abajo.
precacheAndRoute(self.__WB_MANIFEST, { directoryIndex: "" });
cleanupOutdatedCaches();

// Navegación de la SPA → index.html guardado (la API nunca pasa por acá).
// Excepción: la raíz "limpia" sin sesión en este dispositivo se le pide al servidor,
// que ahí muestra la presentación. Con sesión, la app abre al instante como siempre.
const appShell = createHandlerBoundToURL("/index.html");
/** Direcciones donde el servidor muestra la presentación a quien no tiene sesión. */
const LANDING_PATHS = new Set(["/", "/es", "/es/", "/en", "/en/"]);

async function hasSession(): Promise<boolean> {
  try {
    return (await (await caches.open("prefs-v1")).match("/__prefs/session")) != null;
  } catch {
    return true;
  }
}

registerRoute(
  new NavigationRoute(
    async (options) => {
      const { url, request } = options;
      if (LANDING_PATHS.has(url.pathname) && url.search === "" && !(await hasSession())) {
        try {
          const fresh = await fetch(request);
          if (fresh.ok) return fresh;
        } catch {
          // Sin conexión: sigue con la app guardada.
        }
      }
      return appShell(options);
    },
    { denylist: [/^\/api\//, /^\/landing\//] },
  ),
);

// El lector de códigos (.wasm, ~1 MB) se guarda la primera vez que se usa.
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.endsWith(".wasm"),
  async ({ request }) => {
    const cache = await caches.open("wasm-v1");
    const hit = await cache.match(request);
    if (hit) return hit;
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  },
);

// Idioma elegido en la app (lo guarda src/lib/i18n.ts en esta caché).
async function savedLang(): Promise<"es" | "en"> {
  try {
    const res = await (await caches.open("prefs-v1")).match("/__prefs/lang");
    return (await res?.text()) === "en" ? "en" : "es";
  } catch {
    return "es";
  }
}

/** Qué avisar: el push viaja vacío, así que se le pregunta al servidor cuál fue el último. */
async function noticeKind(): Promise<{ kind: string | null; slot: number | null }> {
  try {
    const res = await fetch("/api/push/notice", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(4000) });
    if (res.ok) return await res.json();
  } catch {
    // Sin conexión o sin sesión: se muestra un aviso genérico.
  }
  return { kind: null, slot: null };
}

const CREATINE_TEXT = {
  es: [
    ["¿Tomaste la creatina?", "Todavía no la marcaste hoy."],
    ["Creatina pendiente", "Son las 22:00 y todavía no la marcaste."],
    ["Última llamada: creatina", "Quedan 10 minutos del día para marcarla."],
  ],
  en: [
    ["Did you take your creatine?", "You haven't checked it off today."],
    ["Creatine still pending", "It's 10 PM and it isn't checked off yet."],
    ["Last call: creatine", "10 minutes left in the day to check it off."],
  ],
} as const;

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      const [lang, notice] = await Promise.all([savedLang(), noticeKind()]);
      const en = lang === "en";
      const common = { icon: "/pwa-192x192.png", badge: "/pwa-64x64.png" };
      if (notice.kind === "creatine") {
        const [title, body] = CREATINE_TEXT[lang][Math.min(Math.max(notice.slot ?? 0, 0), 2)];
        // Mismo "tag": cada aviso reemplaza al anterior, y vuelve a sonar.
        // (`renotify` existe en los navegadores pero falta en los tipos de TypeScript.)
        const options: NotificationOptions & { renotify?: boolean } = { ...common, body, tag: "creatine-reminder", renotify: true, data: { url: "/" } };
        await self.registration.showNotification(title, options);
      } else if (notice.kind === "weigh") {
        await self.registration.showNotification(en ? "Did you weigh yourself today?" : "¿Te pesaste hoy?", {
          ...common,
          body: en ? "Log your weight (ideally before eating)." : "Registrá tu peso (mejor en ayunas).",
          tag: "weigh-reminder",
          data: { url: "/peso?registrar=1" },
        });
      } else if (notice.kind === "measure") {
        await self.registration.showNotification(en ? "Time to measure yourself" : "Hora de medirte", {
          ...common,
          body: en ? "Waist (and your progress photos) for the week." : "Cintura (y las fotos de progreso) de la semana.",
          tag: "measure-reminder",
          data: { url: "/peso?registrar=cintura" },
        });
      } else if (notice.kind === "test") {
        await self.registration.showNotification(en ? "Notifications are on" : "Las notificaciones funcionan", {
          ...common,
          body: en ? "This is how your reminders will look." : "Así se van a ver tus recordatorios.",
          tag: "test-notification",
          data: { url: "/" },
        });
      } else {
        // Sin saber cuál era (sin conexión o sin sesión): igual hay que mostrar algo.
        await self.registration.showNotification("Macros", {
          ...common,
          body: en ? "You have a pending reminder." : "Tenés un recordatorio pendiente.",
          tag: "macros-reminder",
          data: { url: "/" },
        });
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url: string = event.notification.data?.url ?? "/";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) {
          await client.focus();
          await client.navigate(url).catch(() => {});
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
