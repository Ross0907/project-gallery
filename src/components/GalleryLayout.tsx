import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { computeLayout, SECTION_HEADER, type Box, type LayoutMode } from "@/lib/layout";

interface GalleryLayoutProps<T> {
  items: T[];
  ratios: number[];
  mode: LayoutMode;
  /** Target row height (justified) or roughly the column width (masonry / grid). */
  size: number;
  gap?: number;
  /** Per-item column span (1 or 2). */
  spans?: number[];
  /** Per-item section title; consecutive equal sections form a titled block. */
  sections?: (string | null)[];
  /** Per-item unit key; consecutive equal keys are kept together (masonry). */
  groups?: string[];
  getKey: (item: T) => string;
  /** Called with the computed boxes (container coordinates) after each layout. */
  onLayout?: (boxes: Box[]) => void;
  renderTile: (item: T, index: number, box: Box) => React.ReactNode;
}

/**
 * Measures its own width and positions tiles absolutely using the chosen
 * layout engine. Re-flows on resize and whenever an aspect ratio changes.
 */
export default function GalleryLayout<T>({
  items,
  ratios,
  mode,
  size,
  gap = 8,
  spans,
  sections,
  groups,
  getKey,
  onLayout,
  renderTile,
}: GalleryLayoutProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // On narrow screens shrink the target so phones still get 2+ tiles per row.
  const effectiveSize = width > 0 && width < 640 ? Math.min(size, Math.max(110, width / 2.6)) : size;

  const layout = useMemo(
    () => computeLayout(mode, ratios, width, effectiveSize, gap, spans, sections, groups),
    [mode, ratios, width, effectiveSize, gap, spans, sections, groups]
  );
  useLayoutEffect(() => {
    onLayout?.(layout.boxes);
  }, [layout, onLayout]);

  // Only animate re-flows after the first real layout, so tiles don't fly in from the corner.
  const [animate, setAnimate] = useState(false);
  useLayoutEffect(() => {
    if (width > 0 && !animate) {
      const id = requestAnimationFrame(() => setAnimate(true));
      return () => cancelAnimationFrame(id);
    }
  }, [width, animate]);

  return (
    <div ref={ref} className={`relative w-full ${animate ? "gallery-animate" : ""}`} style={{ height: layout.height }}>
      {layout.headers?.map((h) => (
        <h2
          key={`h-${h.index}`}
          className="gallery-section-title absolute left-0 right-0"
          style={{ transform: `translate3d(0, ${h.y}px, 0)`, height: SECTION_HEADER }}
        >
          {h.title}
        </h2>
      ))}
      {layout.boxes.map((box) => {
        const item = items[box.index];
        if (!item) return null;
        return (
          <div
            key={getKey(item)}
            className="absolute gallery-tile-pos"
            style={{
              transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
              width: box.width,
              height: box.height,
            }}
          >
            {renderTile(item, box.index, box)}
          </div>
        );
      })}
    </div>
  );
}
