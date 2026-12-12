/**
 * Pure layout engines for the gallery. Each one takes image aspect ratios
 * (width / height) in display order and returns absolute boxes, so the
 * on-screen order always matches the saved order.
 */

export interface Box {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  boxes: Box[];
  height: number;
}

export type LayoutMode = "justified" | "masonry" | "grid";

const clampRatio = (r: number | undefined) => {
  if (!r || !isFinite(r) || r <= 0) return 1;
  // Stop panoramas / tall screenshots from wrecking a row.
  return Math.min(Math.max(r, 0.4), 3.5);
};

/**
 * Justified rows (Google Photos / Flickr style): every row fills the full
 * width, all tiles in a row share one height, and reading order is preserved
 * left→right, top→bottom. Row height floats around `targetHeight`.
 *
 * Uses a small dynamic-programming pass (Knuth–Plass style) to pick row
 * breaks that keep every row as close to the target height as possible,
 * instead of greedy filling which leaves the odd squashed/stretched row.
 */
export function justifiedLayout(
  ratios: number[],
  containerWidth: number,
  targetHeight: number,
  gap: number,
  spans: number[] = []
): LayoutResult {
  if (ratios.length === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  // Large items get a row of their own, up to 2.4x the normal row height.
  const boxes: Box[] = [];
  let y = 0;
  let start = 0;
  const flush = (end: number, final: boolean) => {
    if (end <= start) return;
    const seg = justifiedRows(ratios.slice(start, end), containerWidth, targetHeight, gap, final);
    for (const b of seg.boxes) boxes.push({ ...b, index: b.index + start, y: b.y + y });
    y += seg.height + gap;
  };
  for (let k = 0; k < ratios.length; k++) {
    if ((spans[k] ?? 1) > 1) {
      flush(k, false);
      const r = clampRatio(ratios[k]);
      const h = Math.min(containerWidth / r, targetHeight * 2.4);
      const w = Math.min(containerWidth, h * r);
      boxes.push({ index: k, x: (containerWidth - w) / 2, y, width: w, height: h });
      y += h + gap;
      start = k + 1;
    }
  }
  flush(ratios.length, true);
  boxes.sort((a, b) => a.index - b.index);
  return { boxes, height: Math.max(0, y - gap) };
}

function justifiedRows(
  ratios: number[],
  containerWidth: number,
  targetHeight: number,
  gap: number,
  final: boolean
): LayoutResult {
  const n = ratios.length;
  if (n === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const r = ratios.map(clampRatio);

  // Height a row [i, j) would need to exactly fill the width.
  const rowHeight = (i: number, j: number) => {
    let sum = 0;
    for (let k = i; k < j; k++) sum += r[k];
    return (containerWidth - gap * (j - i - 1)) / sum;
  };

  const maxPerRow = Math.max(1, Math.ceil(containerWidth / (targetHeight * 0.4)));
  const cost = new Array<number>(n + 1).fill(Infinity);
  const breakAt = new Array<number>(n + 1).fill(0);
  cost[0] = 0;

  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= Math.max(0, j - maxPerRow); i--) {
      let h = rowHeight(i, j);
      const isLast = final && j === n;
      // The last row may stay shorter than full width instead of blowing up.
      if (isLast && h > targetHeight) h = targetHeight;
      const dev = (h - targetHeight) / targetHeight;
      // Penalise squashed rows harder than tall ones.
      const penalty = dev < 0 ? dev * dev * 2.5 : dev * dev;
      const c = cost[i] + penalty * 100;
      if (c < cost[j]) {
        cost[j] = c;
        breakAt[j] = i;
      }
      // Once a row is already far shorter than target, more items only make it worse.
      if (h < targetHeight * 0.35) break;
    }
  }

  const rows: [number, number][] = [];
  for (let j = n; j > 0; j = breakAt[j]) rows.unshift([breakAt[j], j]);

  const boxes: Box[] = [];
  let y = 0;
  rows.forEach(([i, j], rowIdx) => {
    let h = rowHeight(i, j);
    const isLast = final && rowIdx === rows.length - 1;
    if (isLast && h > targetHeight) h = targetHeight;
    let x = 0;
    for (let k = i; k < j; k++) {
      // Last tile in a full row absorbs rounding so edges line up exactly.
      const fullRow = !(isLast && h === targetHeight);
      const w = fullRow && k === j - 1 ? containerWidth - x : r[k] * h;
      boxes.push({ index: k, x, y, width: w, height: h });
      x += w + gap;
    }
    y += h + gap;
  });

  return { boxes, height: Math.max(0, y - gap) };
}

/**
 * Balanced masonry: each tile goes into the currently shortest column, so
 * columns end at nearly the same height (unlike round-robin).
 */
export function masonryLayout(
  ratios: number[],
  containerWidth: number,
  targetColumnWidth: number,
  gap: number,
  spans: number[] = []
): LayoutResult {
  const n = ratios.length;
  if (n === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const cols = Math.max(1, Math.round((containerWidth + gap) / (targetColumnWidth + gap)));
  const colW = (containerWidth - gap * (cols - 1)) / cols;
  const heights = new Array<number>(cols).fill(0);
  const boxes: Box[] = [];
  for (let k = 0; k < n; k++) {
    const s = Math.min(cols, Math.max(1, spans[k] ?? 1));
    // pick the run of `s` columns whose tallest column is lowest
    let c = 0;
    let best = Infinity;
    for (let q = 0; q + s <= cols; q++) {
      const top = Math.max(...heights.slice(q, q + s));
      if (top < best - 1) {
        best = top;
        c = q;
      }
    }
    const w = s * colW + (s - 1) * gap;
    const h = w / clampRatio(ratios[k]);
    boxes.push({ index: k, x: c * (colW + gap), y: best, width: w, height: h });
    for (let q = c; q < c + s; q++) heights[q] = best + h + gap;
  }
  return { boxes, height: Math.max(0, Math.max(...heights) - gap) };
}

/** Uniform grid of equal tiles (images are cover-cropped). */
export function gridLayout(
  count: number,
  containerWidth: number,
  targetSize: number,
  gap: number,
  aspect = 4 / 3,
  spans: number[] = []
): LayoutResult {
  if (count === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const cols = Math.max(1, Math.round((containerWidth + gap) / (targetSize + gap)));
  const w = (containerWidth - gap * (cols - 1)) / cols;
  const h = w / aspect;
  const boxes: Box[] = [];
  const taken: boolean[][] = [];
  const free = (r: number, c: number) => !(taken[r]?.[c]);
  const take = (r: number, c: number) => ((taken[r] ??= [])[c] = true);
  let cursor = 0; // first cell that might be free (row-major)
  let rows = 0;
  for (let k = 0; k < count; k++) {
    const s = Math.min(cols, Math.max(1, spans[k] ?? 1));
    let cell = cursor;
    for (;; cell++) {
      const r = Math.floor(cell / cols), c = cell % cols;
      if (c + s > cols) continue;
      let ok = true;
      for (let dr = 0; dr < s && ok; dr++) for (let dc = 0; dc < s && ok; dc++) ok = free(r + dr, c + dc);
      if (ok) break;
    }
    const r = Math.floor(cell / cols), c = cell % cols;
    for (let dr = 0; dr < s; dr++) for (let dc = 0; dc < s; dc++) take(r + dr, c + dc);
    rows = Math.max(rows, r + s);
    boxes.push({ index: k, x: c * (w + gap), y: r * (h + gap), width: s * w + (s - 1) * gap, height: s * h + (s - 1) * gap });
    while (!free(Math.floor(cursor / cols), cursor % cols)) cursor++;
  }
  return { boxes, height: rows * h + (rows - 1) * gap };
}

export function computeLayout(
  mode: LayoutMode,
  ratios: number[],
  containerWidth: number,
  size: number,
  gap: number,
  spans: number[] = []
): LayoutResult {
  if (mode === "masonry") return masonryLayout(ratios, containerWidth, size * 1.25, gap, spans);
  if (mode === "grid") return gridLayout(ratios.length, containerWidth, size * 1.25, gap, 4 / 3, spans);
  return justifiedLayout(ratios, containerWidth, size, gap, spans);
}

/**
 * Pull every selected item out (keeping their relative order) and re-insert
 * them as one block at `insertAt`, an index into the list *without* them.
 */
export function moveBlock<T>(list: T[], isSelected: (item: T) => boolean, insertAt: number): T[] {
  const moving = list.filter(isSelected);
  const rest = list.filter((x) => !isSelected(x));
  const at = Math.min(Math.max(insertAt, 0), rest.length);
  rest.splice(at, 0, ...moving);
  return rest;
}

/**
 * Drag-and-drop of a block: `activeId` was dragged onto `overId`. Moving
 * forward drops the block after the target, moving backward drops it before,
 * which matches how a single sortable item behaves.
 */
export function dropBlock<T extends { id: string }>(
  list: T[],
  selectedIds: Set<string>,
  activeId: string,
  overId: string
): T[] {
  if (activeId === overId || selectedIds.has(overId)) return list;
  const from = list.findIndex((x) => x.id === activeId);
  const to = list.findIndex((x) => x.id === overId);
  if (from < 0 || to < 0) return list;
  const rest = list.filter((x) => !selectedIds.has(x.id));
  const overInRest = rest.findIndex((x) => x.id === overId);
  return moveBlock(list, (x) => selectedIds.has(x.id), from < to ? overInRest + 1 : overInRest);
}
