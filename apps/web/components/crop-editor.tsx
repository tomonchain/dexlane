"use client";

import { Check, RotateCcw, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/misc";
import { cropCardPhoto, defaultCorners, orderCorners, type Point, type Quad } from "@/lib/card-scan";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const CORNER_NAMES = ["Coin haut gauche", "Coin haut droit", "Coin bas droit", "Coin bas gauche"];
/** Agrandissement de la loupe, et son diamètre à l'écran. */
const LOUPE_ZOOM = 3;
const LOUPE_SIZE = 112;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Cadrage à la main d'une photo de carte : la photo d'origine en plein écran, avec quatre poignées à poser sur les
 * coins de la carte. Une loupe montre ce qui se trouve sous le doigt. « Appliquer » rend la carte mise à plat, avec sa
 * marge de fond, comme le recadrage automatique.
 */
export function CropEditor({ file, corners, title, onApply, onClose }: {
  /** Photo d'origine, telle que prise. */
  file: Blob;
  /** Coins déjà repérés (fractions de la largeur et de la hauteur) ; null : un cadre centré est proposé. */
  corners: Quad | null;
  title: string;
  /** Reçoit la carte recadrée et les coins retenus ; la fenêtre se ferme quand la promesse aboutit. */
  onApply: (blob: Blob, corners: Quad) => void | Promise<void>;
  onClose: () => void;
}) {
  const src = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(src), [src]);
  const frame = useRef<HTMLDivElement>(null);
  const [initial, setInitial] = useState<Quad | null>(corners);
  const [points, setPoints] = useState<Quad | null>(corners);
  const [dragging, setDragging] = useState<{ index: number; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const move = (index: number, point: Point) =>
    setPoints((current) => current && (current.map((p, i) => (i === index ? { x: clamp(point.x), y: clamp(point.y) } : p)) as Quad));

  function pointerPosition(e: PointerEvent): Point | null {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  }

  function onKey(index: number, e: KeyboardEvent) {
    const step = e.shiftKey ? 0.02 : 0.004;
    const delta: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const d = delta[e.key];
    if (!d || !points) return;
    e.preventDefault();
    move(index, { x: points[index]!.x + d.x, y: points[index]!.y + d.y });
  }

  async function apply() {
    if (!points || busy) return;
    setBusy(true);
    setError(null);
    try {
      const ordered = orderCorners(points);
      await onApply(await cropCardPhoto(file, ordered), ordered);
    } catch {
      setError(t("Le recadrage n'a pas abouti. Déplace les coins et réessaie."));
      setBusy(false);
    }
  }

  // Tracé du cadre dans l'ordre des coins, quel que soit l'ordre dans lequel les poignées ont été croisées.
  const outline = points ? orderCorners(points) : null;
  const path = outline ? `M${outline.map((p) => `${p.x} ${p.y}`).join("L")}Z` : "";
  const active = dragging && points ? points[dragging.index]! : null;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col gap-3 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] text-white outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0"
          data-testid="crop-editor"
        >
          <div className="mx-auto flex w-full max-w-3xl items-start justify-between gap-3">
            <div className="grid gap-0.5">
              <Dialog.Title className="text-sm font-medium">{title}</Dialog.Title>
              <p className="text-xs text-white/65">{t("Pose chaque poignée sur un coin de la carte.")}</p>
            </div>
            <Dialog.Close
              aria-label={t("Fermer")}
              disabled={busy}
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/10 outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <X className="size-5" />
            </Dialog.Close>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center">
            <div ref={frame} className="relative touch-none select-none">
              <img
                src={src}
                alt={t("Photo d'origine")}
                draggable={false}
                onLoad={(e) => {
                  if (points) return;
                  const proposed = defaultCorners(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                  setInitial(proposed);
                  setPoints(proposed);
                }}
                className="block max-h-[calc(100dvh-13rem)] max-w-full rounded-md"
              />
              {outline && (
                <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
                  <path d={`M0 0H1V1H0Z${path}`} fillRule="evenodd" fill="rgba(0,0,0,0.5)" />
                  <path d={path} fill="none" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                </svg>
              )}
              {points?.map((p, index) => (
                <button
                  key={index}
                  type="button"
                  aria-label={t(CORNER_NAMES[orderCorners(points).indexOf(p)] ?? CORNER_NAMES[index]!)}
                  data-testid={`crop-handle-${index}`}
                  disabled={busy}
                  style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                  className="group absolute flex size-12 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full outline-none active:cursor-grabbing"
                  onPointerDown={(e) => {
                    const rect = frame.current?.getBoundingClientRect();
                    if (!rect) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDragging({ index, width: rect.width, height: rect.height });
                  }}
                  onPointerMove={(e) => {
                    if (dragging?.index !== index) return;
                    const position = pointerPosition(e);
                    if (position) move(index, position);
                  }}
                  onPointerUp={() => setDragging(null)}
                  onPointerCancel={() => setDragging(null)}
                  onKeyDown={(e) => onKey(index, e)}
                >
                  <span className={cn(
                    "size-5 rounded-full border-2 border-white bg-brand/80 shadow-[0_0_0_1px_rgba(0,0,0,0.5)] transition-transform group-focus-visible:ring-2 group-focus-visible:ring-white",
                    dragging?.index === index && "scale-75 bg-transparent",
                  )} />
                </button>
              ))}
              {dragging && active && (
                <div
                  aria-hidden
                  data-testid="crop-loupe"
                  className={cn("pointer-events-none absolute top-2 overflow-hidden rounded-full border-2 border-white bg-black shadow-xl", active.x < 0.5 ? "right-2" : "left-2")}
                  style={{
                    width: LOUPE_SIZE,
                    height: LOUPE_SIZE,
                    backgroundImage: `url(${src})`,
                    backgroundRepeat: "no-repeat",
                    backgroundSize: `${dragging.width * LOUPE_ZOOM}px ${dragging.height * LOUPE_ZOOM}px`,
                    backgroundPosition: `${LOUPE_SIZE / 2 - active.x * dragging.width * LOUPE_ZOOM}px ${LOUPE_SIZE / 2 - active.y * dragging.height * LOUPE_ZOOM}px`,
                  }}
                >
                  <span className="absolute top-1/2 left-0 h-px w-full bg-white/80" />
                  <span className="absolute top-0 left-1/2 h-full w-px bg-white/80" />
                </div>
              )}
            </div>
          </div>

          <div className="mx-auto grid w-full max-w-3xl gap-2">
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <div className="flex gap-2">
              <Button variant="outline" size="lg" disabled={busy || !initial} onClick={() => setPoints(initial)} className="border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white">
                <RotateCcw /> {t("Réinitialiser")}
              </Button>
              <Button size="lg" disabled={busy || !points} onClick={() => void apply()} className="min-w-0 flex-1 bg-white text-black hover:bg-white/90" data-testid="crop-apply">
                {busy ? <><Spinner className="text-black" /> {t("Recadrage…")}</> : <><Check strokeWidth={2.5} /> {t("Appliquer")}</>}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
