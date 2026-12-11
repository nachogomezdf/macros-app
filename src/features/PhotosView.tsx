// Fotos de progreso: captura con una silueta de guía (para repetir el encuadre), línea
// de tiempo y comparador de dos fechas. Las fotos son privadas: se achican en el
// teléfono, se suben al servidor y solo se ven con la sesión iniciada.

import { Camera, ImagePlus, Images, RefreshCw, Trash } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PhotoDTO } from "../../shared/api";
import { diffDays, type ISODate } from "../../shared/dates";
import { PHOTO_MAX_EDGE, PHOTO_POSES, type PhotoPose } from "../../shared/photos";
import { ScreenHeader, ScreenTitle } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Card, Chip, EmptyState, IconButton, Segmented, Skeleton } from "../components/ui";
import { errorMessage } from "../lib/api";
import { fmtKg, fmtRelativeDay, fmtShortDate } from "../lib/format";
import { tr } from "../lib/i18n";
import { usePrimaryAction } from "../lib/primaryAction";
import { useDeletePhoto, usePhotos, useUploadPhoto } from "../lib/queries";
import { useToday } from "../lib/session";

const poseLabel = (p: PhotoPose) => (p === "front" ? tr("Frente", "Front") : p === "side" ? tr("Perfil", "Side") : tr("Espalda", "Back"));
const imageUrl = (id: string) => `/api/photos/${id}/image`;

export function PhotosView({ tabs }: { tabs: ReactNode }) {
  const today = useToday();
  const photos = usePhotos();
  const [capturing, setCapturing] = useState(false);
  const [viewing, setViewing] = useState<PhotoDTO | null>(null);
  const [comparing, setComparing] = useState(false);

  const enabled = photos.data?.enabled ?? true;
  usePrimaryAction(() => enabled && setCapturing(true));

  const list = photos.data?.photos ?? [];
  const byDate = useMemo(() => {
    const map = new Map<ISODate, Partial<Record<PhotoPose, PhotoDTO>>>();
    for (const p of list) map.set(p.date, { ...(map.get(p.date) ?? {}), [p.pose]: p });
    return [...map].sort(([a], [b]) => b.localeCompare(a));
  }, [list]);

  return (
    <>
      <ScreenHeader
        eyebrow={tr("Progreso", "Progress")}
        title={<ScreenTitle>{tr("Fotos", "Photos")}</ScreenTitle>}
        actions={
          enabled && (
            <button
              type="button"
              onClick={() => setCapturing(true)}
              className="press inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent-soft px-4 text-sm font-bold text-accent-text"
            >
              <Camera size={18} strokeWidth={2.4} /> {tr("Sacar", "Take")}
            </button>
          )
        }
      />
      <div className="px-4">
        <div className="mb-3">{tabs}</div>
        {photos.isPending ? (
          <Skeleton heights={[190, 190]} />
        ) : !enabled ? (
          <Card className="fade-in">
            <EmptyState icon={<Camera size={30} />} title={tr("Las fotos no están activadas", "Photos aren't enabled")}>
              {tr(
                "Este servidor no tiene un bucket privado para guardarlas. Las fotos nunca se guardan en un lugar público.",
                "This server has no private bucket to store them. Photos are never kept anywhere public.",
              )}
            </EmptyState>
          </Card>
        ) : byDate.length === 0 ? (
          <Card className="fade-in">
            <EmptyState icon={<Images size={30} />} title={tr("Todavía no hay fotos", "No photos yet")}>
              {tr(
                "Sacá frente, perfil y espalda una vez por semana, con la misma luz y la misma posición. Una guía te ayuda a repetir el encuadre.",
                "Take front, side and back once a week, same light and same position. A guide helps you repeat the framing.",
              )}
              <div className="mt-5">
                <Button onClick={() => setCapturing(true)}>{tr("Sacar las primeras fotos", "Take the first photos")}</Button>
              </div>
            </EmptyState>
          </Card>
        ) : (
          <div className="stagger space-y-3">
            {byDate.length >= 2 && (
              <Button variant="secondary" className="w-full" onClick={() => setComparing(true)}>
                {tr("Comparar dos fechas", "Compare two dates")}
              </Button>
            )}
            {byDate.map(([date, poses]) => (
              <Card key={date} className="p-3.5">
                <div className="mb-2.5 flex items-baseline justify-between gap-2 px-0.5">
                  <p className="font-semibold">
                    {fmtShortDate(date)}
                    {Math.abs(diffDays(date, today)) <= 1 && <span className="font-normal text-ink-2"> · {fmtRelativeDay(date, today).toLowerCase()}</span>}
                  </p>
                  {(poses.front ?? poses.side ?? poses.back)?.weightKg != null && (
                    <p className="text-sm text-ink-2 tabular">{fmtKg((poses.front ?? poses.side ?? poses.back)!.weightKg!)} kg</p>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {PHOTO_POSES.map((pose) => {
                    const p = poses[pose];
                    return p ? (
                      <button key={pose} type="button" onClick={() => setViewing(p)} className="press relative aspect-[3/4] overflow-hidden rounded-xl bg-raised" aria-label={`${poseLabel(pose)} · ${fmtShortDate(date)}`}>
                        <img src={imageUrl(p.id)} alt="" loading="lazy" className="size-full object-cover" />
                        <span className="absolute inset-x-0 bottom-0 bg-black/45 py-0.5 text-center text-[11px] font-semibold text-white">{poseLabel(pose)}</span>
                      </button>
                    ) : (
                      <div key={pose} className="grid aspect-[3/4] place-items-center rounded-xl border border-dashed border-line text-xs text-muted">
                        {poseLabel(pose)}
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <CaptureSheet open={capturing} onClose={() => setCapturing(false)} today={today} photos={list} />
      <ViewerSheet photo={viewing} onClose={() => setViewing(null)} />
      <CompareSheet open={comparing} onClose={() => setComparing(false)} photos={list} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Captura
// ---------------------------------------------------------------------------

/** Silueta de guía, semitransparente: para pararse siempre igual y a la misma distancia. */
function Silhouette({ pose }: { pose: PhotoPose }) {
  const stroke = { fill: "rgb(255 255 255 / 0.07)", stroke: "white", strokeWidth: 1.4, strokeDasharray: "4 3", strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 100 200" className="pointer-events-none absolute inset-0 size-full opacity-60" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {pose === "side" ? (
        <>
          <circle cx="52" cy="20" r="9.5" {...stroke} />
          <path d="M45 34 Q52 31 58 35 L61 78 L62 106 L58 108 L58 150 L59 192 L45 192 L45 150 L44 108 L42 106 L43 78 Z" {...stroke} />
          <path d="M50 42 Q56 70 55 96" fill="none" stroke="white" strokeWidth="1.4" strokeDasharray="4 3" />
        </>
      ) : (
        <>
          <circle cx="50" cy="20" r="9.5" {...stroke} />
          <path d="M31 36 Q50 30 69 36 Q76 40 77 52 L80 100 L72 102 L68 70 L66 108 L64 192 L52 192 L50 128 L48 192 L36 192 L34 108 L32 70 L28 102 L20 100 L23 52 Q24 40 31 36 Z" {...stroke} />
        </>
      )}
    </svg>
  );
}

/** Achica la imagen a PHOTO_MAX_EDGE de lado largo y la pasa a JPEG. */
async function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(tr("No se pudo procesar la foto", "Couldn't process the photo"));
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(tr("No se pudo procesar la foto", "Couldn't process the photo")))), "image/jpeg", 0.82),
  );
}

function CaptureSheet({ open, onClose, today, photos }: { open: boolean; onClose: () => void; today: ISODate; photos: PhotoDTO[] }) {
  return (
    <Sheet open={open} onClose={onClose} title={tr("Fotos de progreso", "Progress photos")} full>
      {open && <CaptureBody today={today} photos={photos} onDone={onClose} />}
    </Sheet>
  );
}

function CaptureBody({ today, photos, onDone }: { today: ISODate; photos: PhotoDTO[]; onDone: () => void }) {
  const toast = useToast();
  const upload = useUploadPhoto();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [cameraError, setCameraError] = useState(false);
  const [timer, setTimer] = useState<0 | 5 | 10>(5);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const doneToday = new Set(photos.filter((p) => p.date === today).map((p) => p.pose));
  const [pose, setPose] = useState<PhotoPose>(PHOTO_POSES.find((p) => !doneToday.has(p)) ?? "front");

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  // La cámara se enciende al abrir (y al darla vuelta) y se apaga siempre al salir.
  useEffect(() => {
    if (shot) return;
    let cancelled = false;
    setCameraError(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(true);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stop();
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => {});
        }
      })
      .catch(() => !cancelled && setCameraError(true));
    return () => {
      cancelled = true;
      stop();
    };
  }, [facing, shot, stop]);

  useEffect(() => {
    if (!shot) return;
    return () => URL.revokeObjectURL(shot.url);
  }, [shot]);

  async function snap() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    try {
      const blob = await toJpeg(v, v.videoWidth, v.videoHeight);
      setShot({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }

  // Cuenta regresiva: se puede apoyar el teléfono y pararse en la guía.
  useEffect(() => {
    if (countdown == null) return;
    if (countdown <= 0) {
      setCountdown(null);
      void snap();
      return;
    }
    const id = window.setTimeout(() => setCountdown((c) => (c == null ? c : c - 1)), 1000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  async function fromFile(f: File) {
    try {
      const bitmap = await createImageBitmap(f, { imageOrientation: "from-image" });
      const blob = await toJpeg(bitmap, bitmap.width, bitmap.height);
      bitmap.close();
      setShot({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      toast({ message: errorMessage(err), tone: "error" });
    }
  }

  function save() {
    if (!shot) return;
    upload.mutate(
      { date: today, pose, image: shot.blob },
      {
        onSuccess: () => {
          doneToday.add(pose);
          const next = PHOTO_POSES.find((p) => !doneToday.has(p));
          toast({ message: tr(`${poseLabel(pose)} guardada`, `${poseLabel(pose)} saved`) });
          setShot(null);
          if (next) setPose(next);
          else onDone();
        },
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  return (
    <div className="space-y-3 pt-1">
      <div className="flex gap-2" role="radiogroup" aria-label={tr("Pose", "Pose")}>
        {PHOTO_POSES.map((p) => (
          <Chip key={p} active={pose === p} onClick={() => !shot && setPose(p)} className="flex-1 justify-center px-2">
            {poseLabel(p)}
            {doneToday.has(p) ? " ✓" : ""}
          </Chip>
        ))}
      </div>

      <div className="relative mx-auto aspect-[3/4] w-full max-w-sm overflow-hidden rounded-3xl bg-black">
        {shot ? (
          <img src={shot.url} alt={tr("Foto sacada", "Captured photo")} className="size-full object-cover" />
        ) : cameraError ? (
          <div className="grid size-full place-items-center p-6 text-center text-sm text-white/80">
            {tr("No pude abrir la cámara. Dale permiso a la app o elegí una foto de tu galería.", "Couldn't open the camera. Allow access for the app or pick a photo from your gallery.")}
          </div>
        ) : (
          <video ref={video} playsInline muted autoPlay className={`size-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} />
        )}
        {!shot && !cameraError && <Silhouette pose={pose} />}
        {countdown != null && countdown > 0 && (
          <div className="absolute inset-0 grid place-items-center bg-black/25 font-display text-9xl font-extrabold text-white" aria-live="assertive">
            {countdown}
          </div>
        )}
      </div>

      {shot ? (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setShot(null)}>
            {tr("Repetir", "Retake")}
          </Button>
          <Button className="flex-1" onClick={save} loading={upload.isPending}>
            {tr("Guardar", "Save")} · {poseLabel(pose)}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5" role="radiogroup" aria-label={tr("Temporizador", "Timer")}>
              {([0, 5, 10] as const).map((t) => (
                <Chip key={t} active={timer === t} onClick={() => setTimer(t)} className="min-h-9 px-3">
                  {t === 0 ? tr("Sin timer", "No timer") : `${t} s`}
                </Chip>
              ))}
            </div>
            <div className="flex">
              <IconButton label={tr("Elegir de la galería", "Pick from gallery")} onClick={() => file.current?.click()}>
                <ImagePlus size={22} />
              </IconButton>
              <IconButton label={tr("Dar vuelta la cámara", "Flip camera")} onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}>
                <RefreshCw size={22} />
              </IconButton>
            </div>
          </div>
          <Button className="w-full" disabled={cameraError || countdown != null} onClick={() => (timer === 0 ? void snap() : setCountdown(timer))}>
            <Camera size={20} /> {countdown != null ? tr("Preparate…", "Get ready…") : tr("Sacar foto", "Take photo")}
          </Button>
          <p className="text-center text-xs text-ink-2">
            {tr("Misma luz, misma distancia y misma pose cada semana: así la comparación sirve.", "Same light, same distance and same pose every week: that's what makes comparing useful.")}
          </p>
        </>
      )}
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void fromFile(f);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ver una foto
// ---------------------------------------------------------------------------

function ViewerSheet({ photo, onClose }: { photo: PhotoDTO | null; onClose: () => void }) {
  const del = useDeletePhoto();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [photo?.id]);
  return (
    <Sheet open={photo != null} onClose={onClose} title={photo ? `${poseLabel(photo.pose)} · ${fmtShortDate(photo.date)}` : ""} full>
      {photo && (
        <div className="space-y-3 pt-1">
          <img src={imageUrl(photo.id)} alt={`${poseLabel(photo.pose)} · ${fmtShortDate(photo.date)}`} className="mx-auto max-h-[70dvh] w-full max-w-sm rounded-3xl object-contain" />
          {photo.weightKg != null && <p className="text-center text-sm text-ink-2 tabular">{fmtKg(photo.weightKg)} kg</p>}
          {confirming ? (
            <Button
              variant="secondary"
              className="w-full text-critical"
              onClick={() => {
                del.mutate(photo.id, { onError: (e) => toast({ message: errorMessage(e), tone: "error" }) });
                toast({ message: tr("Foto borrada", "Photo deleted") });
                onClose();
              }}
            >
              <Trash size={18} /> {tr("Borrar para siempre", "Delete permanently")}
            </Button>
          ) : (
            <Button variant="secondary" className="w-full" onClick={() => setConfirming(true)}>
              <Trash size={18} /> {tr("Borrar foto", "Delete photo")}
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Comparador
// ---------------------------------------------------------------------------

function CompareSheet({ open, onClose, photos }: { open: boolean; onClose: () => void; photos: PhotoDTO[] }) {
  return (
    <Sheet open={open} onClose={onClose} title={tr("Comparar", "Compare")} full>
      {open && <CompareBody photos={photos} />}
    </Sheet>
  );
}

function CompareBody({ photos }: { photos: PhotoDTO[] }) {
  const [pose, setPose] = useState<PhotoPose>(PHOTO_POSES.find((p) => photos.some((x) => x.pose === p)) ?? "front");
  const [mode, setMode] = useState<"side" | "slide">("side");
  const [pos, setPos] = useState(50);
  const ofPose = photos.filter((p) => p.pose === pose).sort((a, b) => a.date.localeCompare(b.date));
  const [beforeId, setBeforeId] = useState<string | null>(null);
  const [afterId, setAfterId] = useState<string | null>(null);
  const before = ofPose.find((p) => p.id === beforeId) ?? ofPose[0] ?? null;
  const after = ofPose.find((p) => p.id === afterId) ?? ofPose.at(-1) ?? null;

  return (
    <div className="space-y-3 pt-1">
      <div className="flex gap-2" role="radiogroup" aria-label={tr("Pose", "Pose")}>
        {PHOTO_POSES.map((p) => (
          <Chip
            key={p}
            active={pose === p}
            onClick={() => {
              setPose(p);
              setBeforeId(null);
              setAfterId(null);
            }}
            className="flex-1 justify-center px-2"
          >
            {poseLabel(p)}
          </Chip>
        ))}
      </div>
      {ofPose.length < 2 ? (
        <p className="py-8 text-center text-sm text-ink-2">{tr("Hacen falta fotos de esta pose en dos fechas distintas.", "You need photos of this pose on two different dates.")}</p>
      ) : (
        <>
          <DatePicker label={tr("Antes", "Before")} photos={ofPose} value={before} onChange={(p) => setBeforeId(p.id)} />
          <DatePicker label={tr("Después", "After")} photos={ofPose} value={after} onChange={(p) => setAfterId(p.id)} />
          <Segmented
            label={tr("Modo", "Mode")}
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: "side", label: tr("Lado a lado", "Side by side") },
              { value: "slide", label: tr("Deslizar", "Slide") },
            ]}
          />
          {before && after &&
            (mode === "side" ? (
              <div className="grid grid-cols-2 gap-2">
                {[before, after].map((p, i) => (
                  <figure key={p.id} className="space-y-1">
                    <img src={imageUrl(p.id)} alt={`${i === 0 ? tr("Antes", "Before") : tr("Después", "After")} · ${fmtShortDate(p.date)}`} className="aspect-[3/4] w-full rounded-2xl object-cover" />
                    <figcaption className="text-center text-xs text-ink-2 tabular">
                      {fmtShortDate(p.date)}
                      {p.weightKg != null ? ` · ${fmtKg(p.weightKg)} kg` : ""}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <div className="mx-auto max-w-sm space-y-1">
                <div className="relative aspect-[3/4] w-full select-none overflow-hidden rounded-2xl bg-raised">
                  <img src={imageUrl(after.id)} alt={tr("Después", "After")} className="absolute inset-0 size-full object-cover" draggable={false} />
                  <img
                    src={imageUrl(before.id)}
                    alt={tr("Antes", "Before")}
                    className="absolute inset-0 size-full object-cover"
                    style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
                    draggable={false}
                  />
                  <span aria-hidden className="absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pos}%` }} />
                  <span aria-hidden className="absolute top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-xs font-bold text-black shadow" style={{ left: `${pos}%` }}>
                    ⇆
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={pos}
                    onChange={(e) => setPos(Number(e.target.value))}
                    aria-label={tr("Deslizar entre las dos fotos", "Slide between the two photos")}
                    className="absolute inset-0 size-full cursor-ew-resize opacity-0"
                  />
                </div>
                <p className="flex justify-between text-xs text-ink-2 tabular">
                  <span>{fmtShortDate(before.date)}</span>
                  <span>{fmtShortDate(after.date)}</span>
                </p>
              </div>
            ))}
        </>
      )}
    </div>
  );
}

function DatePicker({ label, photos, value, onChange }: { label: string; photos: PhotoDTO[]; value: PhotoDTO | null; onChange: (p: PhotoDTO) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-semibold text-ink-2">{label}</p>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {photos.map((p) => (
          <Chip key={p.id} active={value?.id === p.id} onClick={() => onChange(p)} className="min-h-9">
            {fmtShortDate(p.date)}
          </Chip>
        ))}
      </div>
    </div>
  );
}
