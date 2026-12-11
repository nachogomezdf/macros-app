// Notificaciones push de este dispositivo (permiso + suscripción). El estado es uno
// solo para toda la app: si se activa desde un recordatorio, los demás se enteran.

import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";

export type PushState = "checking" | "unsupported" | "needs-install" | "dev" | "denied" | "off" | "on";

let snapshot: { state: PushState; busy: boolean } = { state: "checking", busy: false };
let detected = false;
const listeners = new Set<() => void>();

function update(patch: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const fn of listeners) fn();
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function isIosBrowserTab(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

async function detect(): Promise<PushState> {
  if (isIosBrowserTab()) return "needs-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return "dev";
  if (Notification.permission === "denied") return "denied";
  return (await reg.pushManager.getSubscription()) ? "on" : "off";
}

/** Pide permiso, suscribe este dispositivo y avisa al servidor. Devuelve true si quedó activo. */
export async function enablePush(publicKey: string): Promise<boolean> {
  update({ busy: true });
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      update({ state: permission === "denied" ? "denied" : "off" });
      return false;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    await api.post("/push/subscribe", sub.toJSON());
    update({ state: "on" });
    return true;
  } finally {
    update({ busy: false });
  }
}

export async function disablePush(): Promise<void> {
  update({ busy: true });
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.post("/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
    update({ state: "off" });
  } finally {
    update({ busy: false });
  }
}

export function usePushDevice() {
  const value = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => snapshot,
  );
  useEffect(() => {
    if (detected) return;
    detected = true;
    detect().then((state) => update({ state }), () => update({ state: "unsupported" }));
  }, []);
  return value;
}
