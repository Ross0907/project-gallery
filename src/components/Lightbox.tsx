import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X, ExternalLink, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize, Loader2 } from "lucide-react";
import type { GalleryItem } from "@/lib/gallery";

type LightboxItem = Pick<GalleryItem, "public_url" | "title" | "description"> & {
  thumb_url?: string | null;
  width?: number | null;
  height?: number | null;
};

const MIN = 1;
const MAX = 8;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

interface View {
  s: number;
  x: number;
  y: number;
}
const FIT: View = { s: 1, x: 0, y: 0 };

/**
 * Full-screen image viewer.
 * - Wheel / trackpad zoom toward the cursor, pinch zoom toward the fingers
 * - Drag to pan when zoomed, double-click / double-tap to zoom in or out
 * - Swipe or arrow keys to navigate; thumbnail strip along the bottom
 * - Shows the small thumbnail instantly while the original loads
 */
export default function Lightbox({
  items,
  currentIndex,
  onClose,
  onNavigate,
}: {
  items: LightboxItem[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}) {
  const item = items[currentIndex];
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < items.length - 1;

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(FIT);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [animate, setAnimate] = useState(false);
  // Keyed by URL so re-renders (or a refreshed item list) can never "un-load" the current image.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  /** Placeholder stays under the full image until the fade-in has finished, so nothing ever flashes. */
  const [fadedUrl, setFadedUrl] = useState<string | null>(null);
  const loaded = !!item && loadedUrl === item.public_url;
  const placeholderGone = !!item && loaded && fadedUrl === item.public_url;
  const [chrome, setChrome] = useState(true);
  /** Fitted (unzoomed) image size and stage size, for the minimap. */
  const [geo, setGeo] = useState({ w: 0, h: 0, W: 0, H: 0 });
  const measure = useCallback(() => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (img && stage)
      setGeo({ w: img.offsetWidth, h: img.offsetHeight, W: stage.clientWidth, H: stage.clientHeight });
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [measure]);

  // Both layers get the exact same fitted size (from stored pixel dimensions), so the
  // low-res placeholder and the full image line up pixel for pixel.
  const fitted = (() => {
    const w = item?.width, h = item?.height;
    if (!w || !h || !geo.W || !geo.H) return null;
    const pad = 32; // .lb-frame padding
    const k = Math.min((geo.W - pad) / w, (geo.H - pad) / h, 1);
    return { width: Math.round(w * k), height: Math.round(h * k) };
  })();

  const go = useCallback(
    (i: number) => {
      if (i >= 0 && i < items.length) onNavigate(i);
    },
    [items.length, onNavigate]
  );

  // Reset on image change, preload neighbours.
  useEffect(() => {
    setView(FIT);
    [items[currentIndex - 1], items[currentIndex + 1]].forEach((n) => {
      if (n) new Image().src = n.public_url;
    });
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>(`[data-i="${currentIndex}"]`);
    active?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [currentIndex, items]);

  // Lock page scroll while open.
  useEffect(() => {
    const html = document.documentElement;
    const prev = [html.style.overflow, document.body.style.overflow];
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev[0];
      document.body.style.overflow = prev[1];
    };
  }, []);

  /** Keep the image covering the stage when zoomed in (no empty gutters). */
  const bound = useCallback((v: View): View => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img) return v;
    const s = clamp(v.s, MIN, MAX);
    const w = img.offsetWidth * s;
    const h = img.offsetHeight * s;
    const mx = Math.max(0, (w - stage.clientWidth) / 2);
    const my = Math.max(0, (h - stage.clientHeight) / 2);
    return { s, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  }, []);

  /** Zoom to `s`, keeping the stage point (cx, cy) (relative to centre) fixed. */
  const zoomAt = useCallback(
    (s: number, cx: number, cy: number, smooth = false) => {
      const v = viewRef.current;
      const ns = clamp(s, MIN, MAX);
      const k = ns / v.s;
      setAnimate(smooth);
      setView(bound({ s: ns, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }));
    },
    [bound]
  );

  const stagePoint = (clientX: number, clientY: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    return [clientX - r.left - r.width / 2, clientY - r.top - r.height / 2] as const;
  };

  // Wheel needs a non-passive listener to stop the page from scrolling.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Trackpads send small pixel deltas (and deltaX); pinch arrives with ctrlKey.
      // Mouse wheels send line steps or large deltas. Two-finger scroll pans.
      const trackpadScroll = !e.ctrlKey && e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 40);
      if (trackpadScroll) {
        const v = viewRef.current;
        if (v.s > 1) {
          setAnimate(false);
          setView(bound({ s: v.s, x: v.x - e.deltaX, y: v.y - e.deltaY }));
        }
        return;
      }
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const factor = Math.exp(-clamp(delta, -120, 120) * 0.0035);
      const [cx, cy] = stagePoint(e.clientX, e.clientY);
      zoomAt(viewRef.current.s * factor, cx, cy);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, bound]);

  // Pointer handling: pan, pinch, double-tap, swipe.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number;
    startY: number;
    view: View;
    dist?: number;
    moved: boolean;
    t: number;
  } | null>(null);
  const lastTap = useRef(0);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button,a,.lb-mini")) return;
    stageRef.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    gesture.current = {
      startX: e.clientX,
      startY: e.clientY,
      view: viewRef.current,
      dist: pts.length === 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : undefined,
      moved: false,
      t: Date.now(),
    };
    setAnimate(false);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const pts = [...pointers.current.values()];
    if (pts.length === 2 && g.dist) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const [cx, cy] = stagePoint((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      const ns = clamp(g.view.s * (d / g.dist), MIN, MAX);
      const k = ns / g.view.s;
      setView(bound({ s: ns, x: cx - (cx - g.view.x) * k, y: cy - (cy - g.view.y) * k }));
      g.moved = true;
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true;
    if (g.view.s > 1) setView(bound({ s: g.view.s, x: g.view.x + dx, y: g.view.y + dy }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const wasPinch = pointers.current.size > 1;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) {
      // Pinch ended with one finger still down: restart a pan from here.
      const [p] = [...pointers.current.values()];
      gesture.current = { startX: p.x, startY: p.y, view: viewRef.current, moved: true, t: Date.now() };
      return;
    }
    gesture.current = null;
    if (!g || wasPinch) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    // Swipe to navigate when not zoomed.
    if (viewRef.current.s === 1 && g.moved && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      go(currentIndex + (dx < 0 ? 1 : -1));
      return;
    }
    if (g.moved) return;
    // The stage holds pointer capture, so e.target is the stage, not the image:
    // hit-test the image's on-screen rectangle instead.
    const r = imgRef.current?.getBoundingClientRect();
    const onImage = !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (e.pointerType === "mouse") {
      // Mouse: click the image to zoom in there (the cursor is a magnifier),
      // click again to fit; click outside the image to close.
      const [cx, cy] = stagePoint(e.clientX, e.clientY);
      if (viewRef.current.s > 1.05) {
        setAnimate(true);
        setView(FIT);
      } else if (onImage) zoomAt(2.5, cx, cy, true);
      else onClose();
      return;
    }
    // Touch: tap toggles the controls, double-tap zooms, tap outside closes.
    const now = Date.now();
    if (now - lastTap.current < 280) {
      lastTap.current = 0;
      const [cx, cy] = stagePoint(e.clientX, e.clientY);
      if (viewRef.current.s > 1.05) {
        setAnimate(true);
        setView(FIT);
      } else zoomAt(2.5, cx, cy, true);
    } else {
      lastTap.current = now;
      window.setTimeout(() => {
        if (lastTap.current !== now) return; // became a double-tap
        if (!onImage && viewRef.current.s === 1) onClose();
        else setChrome((c) => !c);
      }, 280);
    }
  };

  const step = (dir: 1 | -1) => zoomAt(viewRef.current.s * (dir > 0 ? 1.6 : 1 / 1.6), 0, 0, true);
  const reset = () => {
    setAnimate(true);
    setView(FIT);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      const panKeys: Record<string, [number, number]> = {
        ArrowLeft: [1, 0], a: [1, 0], ArrowRight: [-1, 0], d: [-1, 0],
        ArrowUp: [0, 1], w: [0, 1], ArrowDown: [0, -1], s: [0, -1],
      };
      const pan = panKeys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (pan && v.s > 1.01) {
        e.preventDefault();
        const stepPx = e.shiftKey ? 320 : 100;
        setAnimate(true);
        setView(bound({ s: v.s, x: v.x + pan[0] * stepPx, y: v.y + pan[1] * stepPx }));
        return;
      }
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(currentIndex - 1);
      else if (e.key === "ArrowRight") go(currentIndex + 1);
      else if (e.key === "+" || e.key === "=") step(1);
      else if (e.key === "-") step(-1);
      else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, go, onClose]);

  const zoomed = view.s > 1.01;

  return (
    <div className="lb-root" role="dialog" aria-modal="true" aria-label={item.title}>
      {/* Top bar */}
      <div className={`lb-bar lb-top ${chrome ? "" : "lb-hidden"}`}>
        <span className="lb-count">
          {currentIndex + 1} <span className="opacity-40">/ {items.length}</span>
        </span>
        <p className="lb-title">{item.title}</p>
        <div className="flex items-center gap-1">
          <button className="lb-btn" onClick={() => step(-1)} disabled={!zoomed} title="Zoom out (−)">
            <ZoomOut className="h-4 w-4" />
          </button>
          <button className="lb-btn w-14 text-xs tabular-nums" onClick={reset} title="Fit to screen (0)">
            {Math.round(view.s * 100)}%
          </button>
          <button className="lb-btn" onClick={() => step(1)} disabled={view.s >= MAX} title="Zoom in (+)">
            <ZoomIn className="h-4 w-4" />
          </button>
          <button className="lb-btn hidden sm:flex" onClick={reset} disabled={!zoomed} title="Fit (0)">
            <Maximize className="h-4 w-4" />
          </button>
          <a className="lb-btn" href={item.public_url} target="_blank" rel="noopener noreferrer" title="Open original">
            <ExternalLink className="h-4 w-4" />
          </a>
          <span className="mx-1 h-5 w-px bg-white/15" />
          <button className="lb-btn" onClick={onClose} title="Close (Esc)">
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Stage */}
      <div
        ref={stageRef}
        className={`lb-stage ${zoomed ? "cursor-grab active:cursor-grabbing" : "lb-fit"}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="lb-frame"
          style={{
            transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.s})`,
            transition: animate ? "transform 0.22s cubic-bezier(0.2, 0, 0, 1)" : "none",
          }}
          onTransitionEnd={() => setAnimate(false)}
        >
          <div className="lb-stack" style={fitted ?? undefined}>
            {item.thumb_url && !placeholderGone && (
              <img
                key={`t-${item.public_url}`}
                src={item.thumb_url}
                alt=""
                aria-hidden
                className="lb-img lb-placeholder"
                style={fitted ?? undefined}
                draggable={false}
              />
            )}
            <img
              key={item.public_url}
              ref={imgRef}
              src={item.public_url}
              alt={item.title}
              className={`lb-img lb-full ${loaded ? "is-ready" : item.thumb_url ? "lb-loading" : ""}`}
              style={fitted ?? undefined}
              draggable={false}
              decoding="async"
              onLoad={(e) => {
                const el = e.currentTarget;
                // Wait until the full-res bitmap is decoded, then fade it in over the identical thumbnail.
                (el.decode ? el.decode() : Promise.resolve())
                  .catch(() => undefined)
                  .then(() => {
                    const url = el.getAttribute("src");
                    setLoadedUrl(url);
                    measure();
                    window.setTimeout(() => setFadedUrl(url), 1500); // fallback if no transitionend
                  });
              }}
              onTransitionEnd={(e) => {
                if (e.propertyName === "opacity") setFadedUrl(e.currentTarget.getAttribute("src"));
              }}
            />
          </div>
        </div>
        {!loaded && <Loader2 className="lb-spinner h-5 w-5 animate-spin" />}

        {zoomed && geo.w > 0 && (
          <Minimap
            src={item.thumb_url || item.public_url}
            geo={geo}
            view={view}
            onJump={(fx, fy) => {
              const v = viewRef.current;
              setAnimate(false);
              setView(bound({ s: v.s, x: -(fx - 0.5) * geo.w * v.s, y: -(fy - 0.5) * geo.h * v.s }));
            }}
          />
        )}

        {hasPrev && (
          <button className={`lb-nav left-2 sm:left-4 ${chrome ? "" : "lb-hidden"}`} onClick={() => go(currentIndex - 1)} title="Previous (←)">
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        {hasNext && (
          <button className={`lb-nav right-2 sm:right-4 ${chrome ? "" : "lb-hidden"}`} onClick={() => go(currentIndex + 1)} title="Next (→)">
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Caption + strip */}
      <div className={`lb-bar lb-bottom ${chrome ? "" : "lb-hidden"}`}>
        {item.description && <p className="lb-desc">{item.description}</p>}
        {items.length > 1 && (
          <div ref={stripRef} className="lb-strip">
            {items.map((it, i) => (
              <button
                key={i}
                data-i={i}
                className={`lb-thumb ${i === currentIndex ? "is-active" : ""}`}
                onClick={() => go(i)}
                aria-label={it.title}
              >
                <img src={it.thumb_url || it.public_url} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Small overview of the whole image with the visible area outlined; click or drag to move there. */
function Minimap({
  src,
  geo,
  view,
  onJump,
}: {
  src: string;
  geo: { w: number; h: number; W: number; H: number };
  view: View;
  onJump: (fx: number, fy: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const MW = 150;
  const MH = Math.max(40, Math.round((MW * geo.h) / geo.w));
  // Visible region in fitted-image pixels, then as fractions of the image.
  const vw = Math.min(1, geo.W / view.s / geo.w);
  const vh = Math.min(1, geo.H / view.s / geo.h);
  const cx = 0.5 - view.x / view.s / geo.w;
  const cy = 0.5 - view.y / view.s / geo.h;
  const left = clamp(cx - vw / 2, 0, 1 - vw);
  const top = clamp(cy - vh / 2, 0, 1 - vh);

  const jump = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    onJump(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1));
  };

  return (
    <div
      ref={ref}
      className="lb-mini"
      style={{ width: MW, height: MH }}
      onPointerDown={(e) => {
        e.stopPropagation();
        dragging.current = true;
        ref.current?.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => dragging.current && jump(e)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      title="Click or drag to move around"
    >
      <img src={src} alt="" draggable={false} />
      <div
        className="lb-mini-view"
        style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${vw * 100}%`, height: `${vh * 100}%` }}
      />
    </div>
  );
}
