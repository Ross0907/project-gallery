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
  /** Section headings (when items carry sections): top of the heading strip + its title. */
  headers?: { y: number; title: string; index: number }[];
}

/** Height reserved above each titled section for its heading. */
export const SECTION_HEADER = 40;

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
 * Masonry that keeps related images together. Consecutive items with the same
 * group key (e.g. a board's front and back, or a project's schematics) form a
 * unit that is never split:
 *  - large items (span 2) stack top-and-bottom in a two-column slot;
 *  - normal items sit side by side in one row spanning as many columns as
 *    there are items (wrapping onto more rows only if they exceed the columns).
 * Units are then placed like balanced masonry: each goes into the run of
 * columns whose tallest column is lowest.
 */
export function masonryLayout(
  ratios: number[],
  containerWidth: number,
  targetColumnWidth: number,
  gap: number,
  spans: number[] = [],
  groups: (string | null | undefined)[] = []
): LayoutResult {
  const n = ratios.length;
  if (n === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  const raw = Math.max(1, Math.round((containerWidth + gap) / (targetColumnWidth + gap)));
  // Units are mostly pairs, so an even column count tiles without a stranded column.
  const cols = groups.some(Boolean) && raw > 1 ? Math.max(2, Math.round(raw / 2) * 2) : raw;
  const colW = (containerWidth - gap * (cols - 1)) / cols;
  const slotW = (s: number) => s * colW + (s - 1) * gap;
  const heights = new Array<number>(cols).fill(0);
  const owner = new Array<number>(cols).fill(-1); // unit that last filled each column
  const boxes: Box[] = [];
  const units: { boxes: Box[]; c: number; s: number; stack: boolean }[] = [];
  // Tuned on the real gallery: 0% holes at desktop widths, ~2-3% on phones.
  const T = { stretch: 0.22, waste: 6, pit: 1.2, widen: 0.3 };
  const MAX_STRETCH = T.stretch; // tiles are cover-cropped, so a small stretch is invisible

  /** Lay a row of items side by side across `s` columns starting at column c, top y. */
  const rowBoxes = (row: number[], c: number, s: number, y: number) => {
    const w = slotW(s);
    const sum = row.reduce((acc, k) => acc + clampRatio(ratios[k]), 0);
    const h = (w - gap * (row.length - 1)) / sum;
    let x = c * (colW + gap);
    return row.map((k, m) => {
      const bw = m === row.length - 1 ? c * (colW + gap) + w - x : clampRatio(ratios[k]) * h;
      const box = { index: k, x, y, width: bw, height: h };
      x += bw + gap;
      return box;
    });
  };
  const stackBoxes = (idx: number[], c: number, s: number, y: number) => {
    const w = slotW(s);
    let yy = y;
    return idx.map((k) => {
      const h = w / clampRatio(ratios[k]);
      const box = { index: k, x: c * (colW + gap), y: yy, width: w, height: h };
      yy += h + gap;
      return box;
    });
  };
  const unitHeight = (bs: Box[]) => Math.max(...bs.map((b) => b.y + b.height)) - bs[0].y;

  /** How far a unit can be stretched down (in px) to meet `target`, or -1 if not allowed. */
  const stretchable = (u: number, target: number) => {
    const U = units[u];
    for (let q = U.c; q < U.c + U.s; q++) if (owner[q] !== u) return -1; // something already sits on it
    const bottom = heights[U.c] - gap;
    const d = target - gap - bottom;
    if (d <= 0) return 0;
    const ref = U.stack ? U.boxes[U.boxes.length - 1].height : U.boxes[0].height;
    return d <= ref * MAX_STRETCH ? d : -1;
  };

  /** Score a candidate placement: low top, little unfillable gap, no stranded 1-column pits. */
  const score = (c: number, s: number, extra: number, uh: number) => {
    const top = Math.max(...heights.slice(c, c + s));
    let waste = 0;
    const seen = new Set<number>();
    for (let q = c; q < c + s; q++) {
      const gapH = top - heights[q];
      if (gapH <= 1) continue;
      const u = owner[q];
      if (u >= 0 && !seen.has(u)) {
        seen.add(u);
        if (stretchable(u, top) >= 0) continue;
      } else if (u >= 0 && stretchable(u, top) >= 0) continue;
      waste += gapH;
    }
    let pit = 0;
    const isPit = (q: number, newH: number) => {
      if (q < 0 || q >= cols) return false;
      const l = q - 1 < 0 ? Infinity : q - 1 >= c && q - 1 < c + s ? newH : heights[q - 1];
      const r = q + 1 >= cols ? Infinity : q + 1 >= c && q + 1 < c + s ? newH : heights[q + 1];
      return heights[q] < Math.min(l, r) - colW * 0.35;
    };
    const newH = top + uh + gap;
    if (isPit(c - 1, newH)) pit += colW * T.pit;
    if (isPit(c + s, newH)) pit += colW * T.pit;
    return top + (T.waste * waste) / s + pit + extra;
  };

  type Spec = { make: (c: number, s: number, y: number) => Box[]; opts: number[]; stack: boolean; rowIdx?: number[] };
  const specs: Spec[] = [];
  {
    let i = 0;
    while (i < n) {
      let j = i + 1;
      const key = groups[i];
      if (key) while (j < n && groups[j] === key) j++;
      const idx = Array.from({ length: j - i }, (_, k) => i + k);
      if (idx.some((k) => (spans[k] ?? 1) > 1)) {
        const w = Math.max(...idx.map((k) => spans[k] ?? 1));
        specs.push({ make: (c, s, y) => stackBoxes(idx, c, s, y), opts: [Math.min(cols, w)], stack: true });
      } else {
        for (let r0 = 0; r0 < idx.length; r0 += cols) {
          const row = idx.slice(r0, r0 + cols);
          const s0 = row.length;
          const opts = [s0];
          if (s0 + 1 <= cols && s0 >= 2) opts.push(s0 + 1);
          // schematics always stay in one flat row; other rows sit in adjacent columns masonry-style
          const flat = !!key && key.endsWith("::schematics");
          specs.push({ make: (c, s, y) => rowBoxes(row, c, s, y), opts, stack: false, rowIdx: flat ? undefined : row });
        }
      }
      i = j;
    }
  }

  /** All candidate (column, span) placements of a unit with their scores. */
  const candidates = (sp: Spec) => {
    const out: { c: number; s: number; v: number; uh: number }[] = [];
    for (const w of sp.opts) {
      if (w > cols) continue;
      const extra = (w - sp.opts[0]) * colW * T.widen;
      const uh = unitHeight(sp.make(0, w, 0));
      for (let q = 0; q + w <= cols; q++) out.push({ c: q, s: w, v: score(q, w, extra, uh), uh });
    }
    return out;
  };

  /** Loose unit: item m goes in column c+m, each at its own column's height (adjacent, masonry-style). */
  const placeLoose = (row: number[]) => {
    const w = row.length;
    let bestC = 0;
    let bestV = Infinity;
    for (let c = 0; c + w <= cols; c++) {
      const hs = heights.slice(c, c + w);
      const v = Math.max(...hs) + (Math.max(...hs) - Math.min(...hs)) * 0.25 + hs.reduce((a, b) => a + b, 0) / w;
      if (v < bestV - 0.5) {
        bestV = v;
        bestC = c;
      }
    }
    row.forEach((k, m) => {
      const q = bestC + m;
      const h = colW / clampRatio(ratios[k]);
      const box = { index: k, x: q * (colW + gap), y: heights[q], width: colW, height: h };
      const id = units.length;
      units.push({ boxes: [box], c: q, s: 1, stack: false });
      boxes.push(box);
      heights[q] = box.y + h + gap;
      owner[q] = id;
    });
  };

  specs.forEach((sp) => {
    if (!sp.stack && sp.rowIdx && sp.rowIdx.length <= cols) {
      placeLoose(sp.rowIdx);
      return;
    }
    const cands = candidates(sp);
    let best = cands[0];
    let bestV = Infinity;
    for (const cd of cands) {
      const v = cd.v;
      if (v < bestV - 0.5) {
        bestV = v;
        best = cd;
      }
    }
    const { c, s } = best;
    const top = Math.max(...heights.slice(c, c + s));
    // stretch the units underneath to meet this one, where that is invisible
    const done = new Set<number>();
    for (let q = c; q < c + s; q++) {
      const u = owner[q];
      if (u < 0 || done.has(u)) continue;
      done.add(u);
      const d = stretchable(u, top);
      if (d > 0) {
        const U = units[u];
        if (U.stack) U.boxes[U.boxes.length - 1].height += d;
        else for (const bx of U.boxes) bx.height += d;
        for (let r = U.c; r < U.c + U.s; r++) heights[r] = top;
      }
    }
    const bs = sp.make(c, s, top);
    const id = units.length;
    units.push({ boxes: bs, c, s, stack: sp.stack });
    boxes.push(...bs);
    const h = unitHeight(bs);
    for (let q = c; q < c + s; q++) {
      heights[q] = top + h + gap;
      owner[q] = id;
    }
  });
  // close the ragged bottom where it's invisible
  const finalTop = Math.max(...heights);
  for (let u = 0; u < units.length; u++) {
    const U = units[u];
    const d = stretchable(u, finalTop);
    if (d > 0) {
      if (U.stack) U.boxes[U.boxes.length - 1].height += d;
      else for (const bx of U.boxes) bx.height += d;
      for (let r = U.c; r < U.c + U.s; r++) heights[r] = finalTop;
    }
  }
  boxes.sort((a, b) => a.index - b.index);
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

/**
 * Lay out consecutive runs of items that share a section as separate blocks,
 * one under the other, each with its own heading. Inside a block the chosen
 * engine runs as usual, so a project's images always stay together.
 */
export function computeLayout(
  mode: LayoutMode,
  ratios: number[],
  containerWidth: number,
  size: number,
  gap: number,
  spans: number[] = [],
  sections: (string | null | undefined)[] = [],
  groups: (string | null | undefined)[] = []
): LayoutResult {
  if (!sections.some((x) => x)) return computeBlock(mode, ratios, containerWidth, size, gap, spans, groups);
  const boxes: Box[] = [];
  const headers: { y: number; title: string; index: number }[] = [];
  let y = 0;
  let start = 0;
  for (let k = 1; k <= ratios.length; k++) {
    if (k < ratios.length && (sections[k] || "") === (sections[start] || "")) continue;
    const title = sections[start] || "";
    if (title) {
      if (y > 0) y += 14; // breathing room between sections
      headers.push({ y, title, index: start });
      y += SECTION_HEADER;
    }
    const block = computeBlock(
      mode,
      ratios.slice(start, k),
      containerWidth,
      size,
      gap,
      spans.slice(start, k),
      groups.slice(start, k)
    );
    for (const b of block.boxes) boxes.push({ ...b, index: b.index + start, y: b.y + y });
    y += block.height + gap;
    start = k;
  }
  return { boxes, height: Math.max(0, y - gap), headers };
}

function computeBlock(
  mode: LayoutMode,
  ratios: number[],
  containerWidth: number,
  size: number,
  gap: number,
  spans: number[],
  groups: (string | null | undefined)[] = []
): LayoutResult {
  if (mode === "masonry") return masonryLayout(ratios, containerWidth, size * 1.25, gap, spans, groups);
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

/** dropBlock, plus the moved items join the section of the item they were dropped on. */
export function dropIntoSection<T extends { id: string; section?: string | null }>(
  list: T[],
  selectedIds: Set<string>,
  activeId: string,
  overId: string
): T[] {
  const next = dropBlock(list, selectedIds, activeId, overId);
  if (next === list) return list;
  const section = list.find((x) => x.id === overId)?.section ?? null;
  return next.map((x) => (selectedIds.has(x.id) && (x.section ?? null) !== section ? { ...x, section } : x));
}
