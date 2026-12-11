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
  gap: number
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
      const isLast = j === n;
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
    const isLast = rowIdx === rows.length - 1;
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
  gap: number
): LayoutResult {
  const n = ratios.length;
  if (n === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const cols = Math.max(1, Math.round((containerWidth + gap) / (targetColumnWidth + gap)));
  const colW = (containerWidth - gap * (cols - 1)) / cols;
  const heights = new Array<number>(cols).fill(0);
  const boxes: Box[] = [];
  for (let k = 0; k < n; k++) {
    let c = 0;
    for (let q = 1; q < cols; q++) if (heights[q] < heights[c] - 1) c = q;
    const h = colW / clampRatio(ratios[k]);
    boxes.push({ index: k, x: c * (colW + gap), y: heights[c], width: colW, height: h });
    heights[c] += h + gap;
  }
  return { boxes, height: Math.max(0, Math.max(...heights) - gap) };
}

/** Uniform grid of equal tiles (images are cover-cropped). */
export function gridLayout(
  count: number,
  containerWidth: number,
  targetSize: number,
  gap: number,
  aspect = 4 / 3
): LayoutResult {
  if (count === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const cols = Math.max(1, Math.round((containerWidth + gap) / (targetSize + gap)));
  const w = (containerWidth - gap * (cols - 1)) / cols;
  const h = w / aspect;
  const boxes: Box[] = [];
  for (let k = 0; k < count; k++) {
    const c = k % cols;
    const row = Math.floor(k / cols);
    boxes.push({ index: k, x: c * (w + gap), y: row * (h + gap), width: w, height: h });
  }
  const rows = Math.ceil(count / cols);
  return { boxes, height: rows * h + (rows - 1) * gap };
}

export function computeLayout(
  mode: LayoutMode,
  ratios: number[],
  containerWidth: number,
  size: number,
  gap: number
): LayoutResult {
  if (mode === "masonry") return masonryLayout(ratios, containerWidth, size * 1.25, gap);
  if (mode === "grid") return gridLayout(ratios.length, containerWidth, size * 1.25, gap);
  return justifiedLayout(ratios, containerWidth, size, gap);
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
