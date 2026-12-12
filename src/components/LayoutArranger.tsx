import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Maximize2, Minimize2 } from "lucide-react";
import GalleryLayout from "@/components/GalleryLayout";
import { dropIntoSection, type Box } from "@/lib/layout";
import { DEFAULT_RATIO, groupsOf, spansOf, tileSrc, type GalleryItem, type ViewPrefs } from "@/lib/gallery";

interface Props {
  order: GalleryItem[];
  ratios: number[];
  report: (id: string, w: number, h: number) => void;
  prefs: ViewPrefs;
  selected: Set<string>;
  onSelect: (id: string, shiftKey: boolean) => void;
  onCommit: (next: GalleryItem[]) => void;
  onToggleSpan: (id: string) => void;
}

interface DragState {
  id: string;
  group: Set<string>;
  w: number;
  h: number;
  dx: number;
  dy: number;
}

const DWELL_MS = 70;

/** Ids of the consecutive run of items sharing `id`'s unit key (a board's views, schematics, …). */
function unitOf(list: GalleryItem[], id: string): string[] {
  const keys = groupsOf(list);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return [id];
  let a = i;
  let b = i;
  while (a > 0 && keys[a - 1] === keys[i]) a--;
  while (b < list.length - 1 && keys[b + 1] === keys[i]) b++;
  return list.slice(a, b + 1).map((x) => x.id);
}
const EDGE = 90; // px from the viewport edge where auto-scroll starts

/**
 * Rearrange directly in the real gallery layout (rows / masonry / grid):
 * tiles are exactly where visitors will see them, and the layout re-flows
 * live while you drag. Click selects, drag moves (a selected group moves
 * together), the corner button makes a tile large.
 */
export default function LayoutArranger({
  order,
  ratios,
  report,
  prefs,
  selected,
  onSelect,
  onCommit,
  onToggleSpan,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxesRef = useRef<Box[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [preview, setPreview] = useState<GalleryItem[] | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });

  // Mutable drag bookkeeping read by the animation loop.
  const st = useRef({
    pending: null as null | { id: string; x: number; y: number; rect: DOMRect },
    drag: null as DragState | null,
    list: order,
    px: 0,
    py: 0,
    cand: null as null | { id: string; since: number },
    lastSwap: null as string | null,
  });

  // Corner-drag resizing: span snaps to half-column steps between 1 and 3.
  const rs = useRef<null | { ids: string[]; x0: number; span0: number; colPx: number; span: number }>(null);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    if (!resizing) return;
    const move = (e: PointerEvent) => {
      const r = rs.current;
      if (!r) return;
      const span = Math.min(3, Math.max(1, Math.round((r.span0 + (e.clientX - r.x0) / r.colPx) * 2) / 2));
      if (span === r.span) return;
      r.span = span;
      const ids = new Set(r.ids);
      setPreview(order.map((it) => (ids.has(it.id) ? { ...it, span } : it)));
    };
    const up = () => {
      const r = rs.current;
      rs.current = null;
      setResizing(false);
      if (r && r.span !== r.span0) {
        const ids = new Set(r.ids);
        onCommit(order.map((it) => (ids.has(it.id) ? { ...it, span: r.span } : it)));
      }
      setPreview(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [resizing, order, onCommit]);

  const shown = preview ?? order;
  st.current.list = shown;

  const ratioById = useMemo(() => {
    const m = new Map<string, number>();
    order.forEach((it, i) => m.set(it.id, ratios[i] ?? DEFAULT_RATIO));
    return m;
  }, [order, ratios]);
  const shownRatios = useMemo(() => shown.map((it) => ratioById.get(it.id) ?? DEFAULT_RATIO), [shown, ratioById]);
  const spans = useMemo(() => spansOf(shown), [shown]);
  const groups = useMemo(() => groupsOf(shown), [shown]);
  const onLayout = useCallback((b: Box[]) => {
    boxesRef.current = b;
  }, []);

  const endDrag = useCallback(
    (commit: boolean) => {
      const s = st.current;
      if (s.drag && commit) {
        const next = s.list;
        if (next.some((it, i) => it.id !== order[i]?.id || it.section !== order[i]?.section)) onCommit(next);
      }
      s.pending = null;
      s.drag = null;
      s.cand = null;
      s.lastSwap = null;
      setDrag(null);
      setPreview(null);
    },
    [order, onCommit]
  );

  // Hit-test + auto-scroll loop while dragging (also re-checks when the pointer is still,
  // so a short dwell over a tile is enough to move there).
  useEffect(() => {
    if (!drag) return;
    const tick = () => {
      const s = st.current;
      const wrap = wrapRef.current;
      if (s.drag && wrap) {
        if (s.py < EDGE) window.scrollBy(0, -Math.ceil((EDGE - s.py) / 6));
        else if (s.py > window.innerHeight - EDGE) window.scrollBy(0, Math.ceil((s.py - window.innerHeight + EDGE) / 6));
        const r = wrap.getBoundingClientRect();
        const x = s.px - r.left;
        const y = s.py - r.top;
        const hit = boxesRef.current.find(
          (b) =>
            x > b.x + b.width * 0.12 && x < b.x + b.width * 0.88 && y > b.y + b.height * 0.12 && y < b.y + b.height * 0.88
        );
        const item = hit ? s.list[hit.index] : undefined;
        if (item && !s.drag.group.has(item.id)) {
          const now = performance.now();
          if (s.cand?.id !== item.id) s.cand = { id: item.id, since: now };
          else if (now - s.cand.since > DWELL_MS && s.lastSwap !== item.id) {
            // Snap to the edge of the target's unit so units are never split.
            const unit = unitOf(s.list, item.id);
            const from = s.list.findIndex((x) => x.id === s.drag!.id);
            const to = s.list.findIndex((x) => x.id === item.id);
            const edge = from < to ? unit[unit.length - 1] : unit[0];
            const next = dropIntoSection(s.list, s.drag.group, s.drag.id, edge);
            s.list = next;
            s.lastSwap = item.id;
            setPreview(next);
          }
        } else {
          s.cand = null;
          if (item) s.lastSwap = null; // back over our own placeholder
        }
      }
    };
    const timer = window.setInterval(tick, 16);
    return () => window.clearInterval(timer);
  }, [drag]);

  // Global pointer tracking for a pending press or an active drag.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const s = st.current;
      s.px = e.clientX;
      s.py = e.clientY;
      if (s.pending && !s.drag && Math.hypot(e.clientX - s.pending.x, e.clientY - s.pending.y) > 6) {
        const { id, rect } = s.pending;
        // A tile always drags its whole unit (front + back, all schematics) unless a selection is being moved.
        const group = selected.has(id) && selected.size > 1 ? new Set(selected) : new Set(unitOf(order, id));
        const k = Math.min(1, 300 / rect.width);
        s.drag = {
          id,
          group,
          w: rect.width * k,
          h: rect.height * k,
          dx: (s.pending.x - rect.left) * k,
          dy: (s.pending.y - rect.top) * k,
        };
        s.list = order;
        setPreview(order);
        setDrag(s.drag);
      }
      if (s.drag) setPointer({ x: e.clientX, y: e.clientY });
    };
    const up = (e: PointerEvent) => {
      const s = st.current;
      if (s.drag) endDrag(true);
      else if (s.pending) {
        onSelect(s.pending.id, e.shiftKey);
        s.pending = null;
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && st.current.drag) {
        e.stopPropagation();
        endDrag(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
    };
  }, [order, selected, onSelect, endDrag]);

  const activeItem = drag ? order.find((x) => x.id === drag.id) : null;
  const stack = drag ? order.filter((x) => drag.group.has(x.id) && x.id !== drag.id).slice(0, 2) : [];

  return (
    <div ref={wrapRef} className={drag ? "arrange-dragging" : resizing ? "arrange-resizing" : undefined}>
      <GalleryLayout
        items={shown}
        ratios={shownRatios}
        spans={spans}
        groups={groups}
        mode={prefs.mode}
        size={prefs.size}
        gap={prefs.gap}
        getKey={(it) => it.id}
        onLayout={onLayout}
        renderTile={(it, i) => {
          const big = (it.span ?? 1) > 1;
          const sel = selected.has(it.id);
          return (
            <div
              className={`arrange-tile ${sel ? "is-selected" : ""} ${drag?.group.has(it.id) ? "is-placeholder" : ""}`}
              title={it.title}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                st.current.pending = {
                  id: it.id,
                  x: e.clientX,
                  y: e.clientY,
                  rect: e.currentTarget.getBoundingClientRect(),
                };
              }}
            >
              <img
                src={tileSrc(it)}
                alt={it.title}
                loading="lazy"
                draggable={false}
                onLoad={(e) => report(it.id, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
              />
              <span className="reorder-pos">{i + 1}</span>
              <span className={`reorder-check ${sel ? "on" : ""}`}>{sel && <Check className="h-3 w-3" />}</span>
              <button
                type="button"
                className={`arrange-size ${big ? "on" : ""}`}
                title={`Size ${Number(it.span ?? 1)}× — click for ${Number(it.span ?? 1) >= 3 ? "1×" : `${Number(it.span ?? 1) + 0.5}×`}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onToggleSpan(it.id)}
              >
                {big ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
              <span
                className="arrange-resize"
                title="Drag to resize (snaps to half-columns)"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  const ids = unitOf(order, it.id);
                  const span0 = Math.max(...order.filter((x) => ids.includes(x.id)).map((x) => Number(x.span ?? 1)));
                  const tile = e.currentTarget.parentElement!.getBoundingClientRect();
                  // a loose pair image is one column wide; a stack is `span0` columns wide
                  const colPx = span0 > 1 ? tile.width / span0 : tile.width;
                  rs.current = { ids, x0: e.clientX, span0, colPx, span: span0 };
                  setResizing(true);
                }}
              />
              <span className="reorder-title">{it.title}</span>
            </div>
          );
        }}
      />

      {drag && activeItem && (
        <div
          className="pointer-events-none fixed z-50"
          style={{ left: pointer.x - drag.dx, top: pointer.y - drag.dy, width: drag.w, height: drag.h }}
        >
          {stack.map((g, k) => (
            <img
              key={g.id}
              src={tileSrc(g)}
              alt=""
              className="absolute inset-0 h-full w-full rounded-lg object-cover opacity-70 shadow-lg"
              style={{ transform: `rotate(${(k + 1) * 4}deg) translate(${(k + 1) * 4}px, ${(k + 1) * 3}px)` }}
            />
          ))}
          <div className="reorder-thumb is-lifted" style={{ aspectRatio: "auto" }}>
            <img src={tileSrc(activeItem)} alt="" draggable={false} />
          </div>
          {drag.group.size > 1 && (
            <span className="absolute -right-2 -top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground shadow">
              {drag.group.size}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
