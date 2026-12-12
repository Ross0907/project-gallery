import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Check,
  X,
  Undo2,
  Redo2,
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowDownUp,
  LayoutDashboard,
  List,
  MousePointerClick,
  Hash,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import LayoutArranger from "@/components/LayoutArranger";
import ViewControls from "@/components/ViewControls";
import { dropIntoSection, moveBlock } from "@/lib/layout";
import { tileSrc, useAspectRatios, type GalleryItem, type ViewPrefs } from "@/lib/gallery";

interface ReorderBoardProps {
  items: GalleryItem[];
  prefs: ViewPrefs;
  saving: boolean;
  onSave: (ordered: GalleryItem[]) => void;
  onCancel: () => void;
}

function Thumb({
  item,
  position,
  selected,
  dimmed,
  onSelect,
}: {
  item: GalleryItem;
  position: number;
  selected: boolean;
  dimmed: boolean;
  onSelect: (e: React.MouseEvent) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={onSelect}
      className={`reorder-thumb group ${selected ? "is-selected" : ""} ${isDragging || dimmed ? "is-ghost" : ""}`}
      title={item.title}
    >
      <img src={tileSrc(item)} alt={item.title} loading="lazy" draggable={false} />
      <span className="reorder-pos">{position}</span>
      <span className={`reorder-check ${selected ? "on" : ""}`}>{selected && <Check className="h-3 w-3" />}</span>
      <span className="reorder-title">{item.title}</span>
    </div>
  );
}

/**
 * Rearranging surface. "Layout" arranges directly in the real gallery layout
 * (what visitors see, re-flowing live while dragging; tiles can be made large);
 * "Compact" uses uniform thumbnails for long moves. Multi-select, sort presets, undo/redo.
 */
export default function ReorderBoard({ items, prefs, saving, onSave, onCancel }: ReorderBoardProps) {
  const [order, setOrder] = useState<GalleryItem[]>(items);
  const [past, setPast] = useState<GalleryItem[][]>([]);
  const [future, setFuture] = useState<GalleryItem[][]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [thumb, setThumb] = useState(140);
  const [view, setView] = useState<"layout" | "compact">("layout");
  // Arrange in masonry by default: that's where position decides which column a tile lands in.
  const [lprefs, setLprefs] = useState<ViewPrefs>({ ...prefs, mode: "masonry" });
  const [jumpTo, setJumpTo] = useState("");

  const { ratios, report } = useAspectRatios(order);

  const same = (a: GalleryItem[], b: GalleryItem[]) =>
    a.length === b.length && a.every(
      (it, i) => it.id === b[i].id && (it.span ?? 1) === (b[i].span ?? 1) && (it.section ?? null) === (b[i].section ?? null)
    );
  const dirty = useMemo(() => !same(order, items), [order, items]);

  const commit = useCallback(
    (next: GalleryItem[]) => {
      if (same(next, order)) return;
      setPast((p) => [...p.slice(-99), order]);
      setFuture([]);
      setOrder(next);
    },
    [order]
  );

  const undo = useCallback(() => {
    if (!past.length) return;
    setFuture([order, ...future]);
    setOrder(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }, [order, past, future]);

  const redo = useCallback(() => {
    if (!future.length) return;
    setPast([...past, order]);
    setOrder(future[0]);
    setFuture(future.slice(1));
  }, [order, past, future]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(order.map((i) => i.id)));
      } else if (e.key === "Escape" && !activeId) {
        setSelected(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, order, activeId]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleSelect = (id: string, e: React.MouseEvent) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && anchor) {
        const a = order.findIndex((x) => x.id === anchor);
        const b = order.findIndex((x) => x.id === id);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i++) next.add(order[i].id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!e.shiftKey) setAnchor(id);
  };

  const groupDrag = activeId !== null && selected.has(activeId) && selected.size > 1;

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    const a = String(e.active.id);
    setActiveId(null);
    if (!e.over) return;
    const group = selected.has(a) ? selected : new Set([a]);
    commit(dropIntoSection(order, group, a, String(e.over.id)));
  };

  const isSel = (x: GalleryItem) => selected.has(x.id);
  const setSpan = (ids: Set<string>, span: number) =>
    commit(order.map((it) => (ids.has(it.id) ? { ...it, span } : it)));
  const toggleSpan = (id: string) => {
    const it = order.find((x) => x.id === id);
    if (it) setSpan(new Set([id]), Number(it.span ?? 1) >= 3 ? 1 : Number(it.span ?? 1) + 0.5); // 1 → 1.5 → … → 3 → 1
  };
  const selectId = (id: string, shiftKey: boolean) => handleSelect(id, { shiftKey } as React.MouseEvent);
  const moveSelectedTo = (pos: number) => commit(moveBlock(order, isSel, pos));

  const sortBy = (kind: "newest" | "oldest" | "az" | "za" | "reverse" | "original") => {
    const next = [...order];
    if (kind === "newest") next.sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (kind === "oldest") next.sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (kind === "az") next.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    if (kind === "za") next.sort((a, b) => b.title.localeCompare(a.title, undefined, { numeric: true }));
    if (kind === "reverse") next.reverse();
    commit(kind === "original" ? [...items] : next);
  };

  const activeItem = activeId ? order.find((x) => x.id === activeId) : null;
  const groupItems = groupDrag ? order.filter(isSel).slice(0, 3) : [];

  return (
    <div className="space-y-4">
      {/* Sticky toolbar */}
      <div className="sticky top-[65px] z-30 -mx-4 px-4 py-3 bg-background/90 backdrop-blur border-b border-border flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => onSave(order)} disabled={saving || !dirty} className="gap-1.5">
          <Check className="h-4 w-4" />
          {saving ? "Saving…" : "Save order"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            if (!dirty || confirm("Discard your rearrangement?")) onCancel();
          }}
        >
          <X className="h-4 w-4" /> Cancel
        </Button>

        <div className="mx-1 h-6 w-px bg-border" />

        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">
          <Undo2 className="h-4 w-4" />
        </Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)">
          <Redo2 className="h-4 w-4" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="gap-1.5">
              <ArrowDownUp className="h-4 w-4" /> Sort
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onClick={() => sortBy("newest")}>Newest first</DropdownMenuItem>
            <DropdownMenuItem onClick={() => sortBy("oldest")}>Oldest first</DropdownMenuItem>
            <DropdownMenuItem onClick={() => sortBy("az")}>Title A → Z</DropdownMenuItem>
            <DropdownMenuItem onClick={() => sortBy("za")}>Title Z → A</DropdownMenuItem>
            <DropdownMenuItem onClick={() => sortBy("reverse")}>Reverse current</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => sortBy("original")}>Reset to saved order</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex items-center rounded-lg bg-secondary p-0.5">
          <Button
            size="sm"
            variant={view === "layout" ? "secondary" : "ghost"}
            className={`h-7 gap-1.5 ${view === "layout" ? "bg-background" : ""}`}
            onClick={() => setView("layout")}
            title="Arrange in the real gallery layout"
          >
            <LayoutDashboard className="h-4 w-4" /> Layout
          </Button>
          <Button
            size="sm"
            variant={view === "compact" ? "secondary" : "ghost"}
            className={`h-7 gap-1.5 ${view === "compact" ? "bg-background" : ""}`}
            onClick={() => setView("compact")}
            title="Small uniform thumbnails, for long moves"
          >
            <List className="h-4 w-4" /> Compact
          </Button>
        </div>

        {view === "layout" && (
          <div className="ml-auto">
            <ViewControls prefs={lprefs} onChange={(p) => setLprefs((o) => ({ ...o, ...p }))} compact />
          </div>
        )}

        {view === "compact" && (
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            Thumbs
            <input
              type="range"
              min={90}
              max={240}
              step={10}
              value={thumb}
              onChange={(e) => setThumb(Number(e.target.value))}
              className="h-1 w-24 cursor-pointer accent-[hsl(var(--primary))]"
            />
          </label>
        )}

        {/* Selection actions (row always present so the grid never jumps) */}
        {selected.size === 0 && (
          <p className="basis-full flex min-h-7 items-center gap-1.5 pt-2 text-xs text-muted-foreground">
            <MousePointerClick className="h-3.5 w-3.5 shrink-0" />
            Drag a tile to where it should appear · click to select (Shift-click for a range, Ctrl+A for all) · drag a
            selected tile to move the group · <Maximize2 className="inline h-3 w-3" /> makes a tile large · Ctrl+Z to undo
          </p>
        )}
        {selected.size > 0 && (
          <div className="basis-full flex min-h-7 flex-wrap items-center gap-2 pt-2 text-sm">
            <span className="rounded-md bg-primary/15 px-2 py-1 text-xs font-medium text-primary">
              {selected.size} selected
            </span>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => moveSelectedTo(0)}>
              <ArrowUpToLine className="h-3.5 w-3.5" /> Move to start
            </Button>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => moveSelectedTo(order.length)}>
              <ArrowDownToLine className="h-3.5 w-3.5" /> Move to end
            </Button>
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseInt(jumpTo, 10);
                if (!isNaN(n)) {
                  moveSelectedTo(n - 1);
                  setJumpTo("");
                }
              }}
            >
              <Hash className="h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="number"
                min={1}
                max={order.length}
                value={jumpTo}
                onChange={(e) => setJumpTo(e.target.value)}
                placeholder="pos"
                className="h-7 w-16 rounded-md border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <Button type="submit" size="sm" variant="outline" className="h-7 text-xs" disabled={!jumpTo}>
                Move here
              </Button>
            </form>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setSpan(selected, 2)}>
              <Maximize2 className="h-3.5 w-3.5" /> Large
            </Button>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setSpan(selected, 1)}>
              <Minimize2 className="h-3.5 w-3.5" /> Normal
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}
      </div>

      {view === "layout" ? (
        <LayoutArranger
          order={order}
          ratios={ratios}
          report={report}
          prefs={lprefs}
          selected={selected}
          onSelect={selectId}
          onCommit={commit}
          onToggleSpan={toggleSpan}
        />
      ) : (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onDragCancel={() => setActiveId(null)}
          >
            <SortableContext items={order.map((x) => x.id)} strategy={rectSortingStrategy}>
              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumb}px, 1fr))` }}
              >
                {order.map((item, i) => (
                  <Thumb
                    key={item.id}
                    item={item}
                    position={i + 1}
                    selected={selected.has(item.id)}
                    dimmed={groupDrag && selected.has(item.id) && item.id !== activeId}
                    onSelect={(e) => handleSelect(item.id, e)}
                  />
                ))}
              </div>
            </SortableContext>
            <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
              {activeItem ? (
                <div className="relative" style={{ width: thumb, height: thumb }}>
                  {groupDrag &&
                    groupItems
                      .filter((g) => g.id !== activeItem.id)
                      .slice(0, 2)
                      .map((g, k) => (
                        <img
                          key={g.id}
                          src={tileSrc(g)}
                          alt=""
                          className="absolute inset-0 h-full w-full rounded-lg object-cover opacity-70 shadow-lg"
                          style={{ transform: `rotate(${(k + 1) * 4}deg) translate(${(k + 1) * 4}px, ${(k + 1) * 3}px)` }}
                        />
                      ))}
                  <div className="reorder-thumb is-lifted">
                    <img src={tileSrc(activeItem)} alt={activeItem.title} draggable={false} />
                  </div>
                  {groupDrag && (
                    <span className="absolute -right-2 -top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground shadow">
                      {selected.size}
                    </span>
                  )}
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        </>
      )}
    </div>
  );
}
