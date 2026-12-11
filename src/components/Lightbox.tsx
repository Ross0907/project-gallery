import { useState, useEffect, useCallback, useRef } from "react";
import { X, ExternalLink, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import type { GalleryItem } from "@/lib/gallery";

export default function Lightbox({
  items,
  currentIndex,
  onClose,
  onNavigate,
}: {
  items: Pick<GalleryItem, "public_url" | "title" | "description">[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}) {
  const item = items[currentIndex];
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < items.length - 1;
  const [zoom, setZoom] = useState(1);
  const imgRef = useRef<HTMLDivElement>(null);
  const lastDistRef = useRef<number | null>(null);

  // Reset zoom on image change
  useEffect(() => { setZoom(1); }, [currentIndex]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && hasPrev) onNavigate(currentIndex - 1);
      if (e.key === "ArrowRight" && hasNext) onNavigate(currentIndex + 1);
      if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(z + 0.25, 4));
      if (e.key === "-") setZoom((z) => Math.max(z - 0.25, 0.5));
    },
    [currentIndex, hasPrev, hasNext, onClose, onNavigate]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    const bodyOverflow = document.body.style.overflow;
    const bodyOverscroll = document.body.style.overscrollBehavior;
    const htmlOverflow = document.documentElement.style.overflow;
    const htmlOverscroll = document.documentElement.style.overscrollBehavior;

    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.overscrollBehavior = "none";

    return () => {
      document.body.style.overflow = bodyOverflow;
      document.body.style.overscrollBehavior = bodyOverscroll;
      document.documentElement.style.overflow = htmlOverflow;
      document.documentElement.style.overscrollBehavior = htmlOverscroll;
    };
  }, []);

  // Pinch-to-zoom
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lastDistRef.current = Math.hypot(dx, dy);
    }
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2 && lastDistRef.current !== null) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scale = dist / lastDistRef.current;
      setZoom((z) => Math.min(Math.max(z * scale, 0.5), 4));
      lastDistRef.current = dist;
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    lastDistRef.current = null;
  }, []);

  // Mouse wheel zoom
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setZoom((z) => Math.min(Math.max(z + delta, 0.5), 4));
  }, []);

  return (
    <div
      className="fixed inset-0 bg-black/95 z-50 flex flex-col overscroll-none"
      onClick={onClose}
      onWheelCapture={(e) => e.preventDefault()}
    >
      {/* Close */}
      <button
        className="absolute top-3 right-3 sm:top-5 sm:right-5 text-white/60 hover:text-white transition-colors z-10"
        onClick={onClose}
      >
        <X className="w-6 h-6 sm:w-7 sm:h-7" />
      </button>

      {/* Image area */}
      <div
        className="flex-1 flex items-center justify-center px-10 sm:px-16 pt-4 sm:pt-6 pb-2 min-h-0 overflow-hidden touch-none"
        ref={imgRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onWheel={handleWheel}
      >
        {/* Prev */}
        {hasPrev && (
          <button
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors z-10"
            onClick={(e) => { e.stopPropagation(); onNavigate(currentIndex - 1); }}
          >
            <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        )}

        <img
          src={item.public_url}
          alt={item.title}
          className="max-w-full max-h-[70vh] object-contain rounded-lg shadow-2xl transition-transform duration-200 select-none"
          style={{ transform: `scale(${zoom})` }}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
        />

        {/* Next */}
        {hasNext && (
          <button
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors z-10"
            onClick={(e) => { e.stopPropagation(); onNavigate(currentIndex + 1); }}
          >
            <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        )}
      </div>

      {/* Zoom controls */}
      <div className="absolute bottom-28 sm:bottom-24 right-3 sm:right-6 flex flex-col gap-2 z-10">
        <button
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors"
          onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.min(z + 0.25, 4)); }}
          title="Zoom in (+)"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors"
          onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.max(z - 0.25, 0.5)); }}
          title="Zoom out (-)"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        {zoom !== 1 && (
          <button
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors"
            onClick={(e) => { e.stopPropagation(); setZoom(1); }}
            title="Reset zoom"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
        {zoom !== 1 && (
          <span className="text-white/50 text-[10px] text-center">{Math.round(zoom * 100)}%</span>
        )}
      </div>

      {/* Info bar at bottom */}
      <div
        className="shrink-0 px-4 sm:px-6 py-3 sm:py-4 flex flex-col items-center gap-1 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-white font-medium text-xs sm:text-sm">{item.title}</p>
        {item.description && (
          <p className="text-white/60 text-[10px] sm:text-xs max-w-lg">{item.description}</p>
        )}
        <div className="flex items-center gap-4 mt-1 sm:mt-2">
          <span className="text-white/40 text-[10px] sm:text-xs">
            {currentIndex + 1} / {items.length}
          </span>
          <a
            href={item.public_url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-primary text-[10px] sm:text-xs font-medium hover:text-primary/80 transition-colors"
          >
            <ExternalLink className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            Open image
          </a>
        </div>
      </div>
    </div>
  );
}
