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
  final: boolean,
  clamp = true
): LayoutResult {
  const n = ratios.length;
  if (n === 0 || containerWidth <= 0) return { boxes: [], height: 0 };
  // single images are clamped (panoramas); grouped units pass their true combined aspect
  const r = clamp ? ratios.map(clampRatio) : ratios.slice();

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
 * Packed "mosaic" layout that keeps related images together and leaves no holes.
 *
 * Items are grouped into units: consecutive items with the same group key (a board's
 * front/back, a project's schematics or plots). A unit is never split: its images sit
 * side by side at one height. Large units (span > 1) become blocks shown top-and-bottom
 * at `span` columns wide; consecutive large units share one block at equal height.
 * Each block sits on one side (alternating) and the space beside it is filled with
 * justified rows of the following units, scaled so they end exactly level with the
 * block. Everything else is full-width justified rows. Every row fills the width and
 * every band ends flat, so there are no gaps.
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
  const W = containerWidth;
  const visCols = Math.max(1, Math.round((W + gap) / (targetColumnWidth + gap)));
  const colW = (W - gap * (visCols - 1)) / visCols;
  const rowH = colW / 1.3; // a normal tile's height
  const r = (k: number) => clampRatio(ratios[k]);
  const boxes: Box[] = [];

  type Unit = { idx: number[]; span: number; key: string };
  const units: Unit[] = [];
  for (let i = 0; i < n; ) {
    let j = i + 1;
    const key = groups[i];
    if (key) while (j < n && groups[j] === key) j++;
    const idx = Array.from({ length: j - i }, (_, k) => i + k);
    units.push({ idx, span: Math.max(...idx.map((k) => spans[k] ?? 1)), key: key ?? "" });
    i = j;
  }
  const isBig = (u: Unit) => u.span > 1;
  /** A unit's aspect as one tile: its images side by side. */
  const aspect = (u: Unit) => u.idx.reduce((a, k) => a + r(k), 0);

  /** Expand a unit's tile into its images, side by side. */
  const expand = (u: Unit, x: number, y: number, w: number, h: number) => {
    const inner = w - gap * (u.idx.length - 1);
    const sum = aspect(u);
    let xx = x;
    u.idx.forEach((k, m) => {
      const bw = m === u.idx.length - 1 ? x + w - xx : (inner * r(k)) / sum;
      boxes.push({ index: k, x: xx, y, width: bw, height: h });
      xx += bw + gap;
    });
  };

  /** Justified rows of units in a box of width `w` starting at (x, y); scale heights by f. */
  // Large side-by-side units (e.g. schematics) get a row of their own, so they show big.
  const rowsOf = (us: Unit[], w: number, target: number, final: boolean): LayoutResult => {
    const out: Box[] = [];
    let y0 = 0;
    let start = 0;
    const flush = (end: number, last: boolean) => {
      if (end <= start) return;
      const lay = justifiedRows(us.slice(start, end).map(aspect), w, target, gap, last, false);
      for (const b of lay.boxes) out.push({ ...b, index: b.index + start, y: b.y + y0 });
      y0 += lay.height + gap;
    };
    us.forEach((u, k) => {
      if (isBig(u)) {
        flush(k, false);
        start = k;
        flush(k + 1, false);
        start = k + 1;
      }
    });
    flush(us.length, final);
    return { boxes: out, height: Math.max(0, y0 - gap) };
  };
  const placeRows = (us: Unit[], x: number, y: number, w: number, target: number, final: boolean, fitH?: number) => {
    const lay = rowsOf(us, w, target, final);
    // rows keep their order; scale each row's height (cover-crop) and restack
    const rowYs = [...new Set(lay.boxes.map((b) => b.y))].sort((a, b) => a - b);
    const sumH = rowYs.reduce((a, ry) => a + lay.boxes.find((b) => b.y === ry)!.height, 0);
    const f = fitH === undefined ? 1 : (fitH - gap * (rowYs.length - 1)) / sumH;
    let yy = y;
    for (const ry of rowYs) {
      const inRow = lay.boxes.filter((b) => b.y === ry);
      const h = inRow[0].height * f;
      for (const b of inRow) expand(us[b.index], x + b.x, yy, b.width, h);
      yy += h + gap;
    }
    return yy - y; // includes trailing gap
  };

  const maxRow = (us: Unit[], w: number) => Math.max(...rowsOf(us, w, rowH, false).boxes.map((b) => b.height));

  /** Draw a block of stacks (each top-and-bottom) side by side at equal height in [x, x+bw]. */
  // Tall images (portrait) in a block stand side by side; wide ones stack top-and-bottom.
  const sideBySide = (u: Unit) =>
    u.idx.length > 1 && (u.idx.every((k) => r(k) < 0.9) || u.key.endsWith("::schematics"));
  const blockGeom = (stacks: Unit[], bw: number) => {
    // member height = k * width + g
    const ks = stacks.map((u) => (sideBySide(u) ? 1 / aspect(u) : u.idx.reduce((a, k) => a + 1 / r(k), 0)));
    const gs = stacks.map((u, m) => (sideBySide(u) ? -gap * (u.idx.length - 1) * ks[m] : gap * (u.idx.length - 1)));
    const avail = bw - gap * (stacks.length - 1);
    const Hb = (avail + gs.reduce((a, g, m) => a + g / ks[m], 0)) / ks.reduce((a, k) => a + 1 / k, 0);
    return { ks, gs, Hb };
  };
  const drawBlock = (stacks: Unit[], bx: number, bw: number, y: number, H: number) => {
    const { ks, gs, Hb } = blockGeom(stacks, bw);
    const scale = (H - Math.max(0, gs[0])) / (Hb - Math.max(0, gs[0]));
    let x = bx;
    stacks.forEach((u, m) => {
      const w = m === stacks.length - 1 ? bx + bw - x : (Hb - gs[m]) / ks[m];
      if (sideBySide(u)) {
        expand(u, x, y, w, H);
        x += w + gap;
        return;
      }
      let yy = y;
      u.idx.forEach((k, q) => {
        const h = q === u.idx.length - 1 ? y + H - yy : (w / r(k)) * scale;
        boxes.push({ index: k, x, y: yy, width: w, height: h });
        yy += h + gap;
      });
      x += w + gap;
    });
  };

  let y = 0;
  let left = true;
  let i = 0;
  // A block starts at a large unit that stacks (front above back). Large side-by-side units
  // (tall pairs, schematics) join a block only right after one; otherwise they flow in rows.
  const startsBlock = (u: Unit) => isBig(u);
  while (i < units.length) {
    if (!startsBlock(units[i])) {
      // full-width rows up to the next block
      let run: Unit[] = [];
      while (i < units.length && !startsBlock(units[i])) run.push(units[i++]);
      const isSchU = (u: Unit) => u.key.endsWith("::schematics");
      if (W < 900) {
        // phones / tablets: schematics and loose plots may wrap one by one, so no row gets thin
        const flat = run.flatMap((u) =>
          (isSchU(u) || u.key.endsWith("::misc")) && u.idx.length > 1
            ? u.idx.map((kk) => ({ idx: [kk], span: u.span, key: u.key }))
            : [u]
        );
        y += placeRows(flat, 0, y, W, rowH, i >= units.length);
        continue;
      }
      // schematics share a row with the next few items so they're readable but not full-width huge
      let seg: Unit[] = [];
      // loose plots of a project stay in order but may wrap across rows (keeps every row even)
      run = run.flatMap((u) =>
        u.key.endsWith("::misc") && u.idx.length > 1 ? u.idx.map((kk) => ({ idx: [kk], span: u.span, key: u.key })) : [u]
      );
      for (let q = 0; q < run.length; q++) {
        if (!isSchU(run[q])) {
          seg.push(run[q]);
          continue;
        }
        const cap = rowH * 2.1;
        // a short group before the schematics never gets a full-width row of its own: it joins them
        const segA = seg.reduce((acc, u) => acc + aspect(u), 0);
        const joinSeg = seg.length > 0 && W / segA > cap * 0.9;
        if (seg.length && !joinSeg) y += placeRows(seg, 0, y, W, rowH, false);
        const row = joinSeg ? [...seg, run[q]] : [run[q]];
        seg = [];
        let A = row.reduce((acc, u) => acc + aspect(u), 0);
        // fill the schematics row up to a comfortable height; a group of loose plots may be
        // split so only as many plots as needed join (keeps the schematics a readable size)
        const capS = rowH * 1.7;
        while (q + 1 < run.length && !isSchU(run[q + 1]) && W / A > capS) {
          const nx = run[q + 1];
          if (nx.key.endsWith("::misc") && nx.idx.length > 1 && W / (A + aspect(nx)) < capS * 0.8) {
            const one: Unit = { idx: [nx.idx[0]], span: nx.span, key: nx.key };
            run[q + 1] = { idx: nx.idx.slice(1), span: nx.span, key: nx.key };
            row.push(one);
            A += aspect(one);
            continue;
          }
          row.push(run[++q]);
          A += aspect(row[row.length - 1]);
        }
        const inner = gap * (row.reduce((acc, u) => acc + u.idx.length, 0) - 1);
        const h = Math.min((W - inner) / A, cap * 1.6);
        let xx = 0;
        row.forEach((u, m) => {
          const uw = m === row.length - 1 ? W - xx : ((W - inner) * aspect(u)) / A + gap * (u.idx.length - 1);
          expand(u, xx, y, uw, h);
          xx += uw + gap;
        });
        y += h + gap;
      }
      if (seg.length) y += placeRows(seg, 0, y, W, rowH, i >= units.length);
      continue;
    }
    const stacks: Unit[] = [];
    while (i < units.length && isBig(units[i])) stacks.push(units[i++]);
    const run: Unit[] = [];
    // schematics never go beside a block (they'd be too small to read): they flow full width below
    const isSch = (u: Unit) => u.key.endsWith("::schematics");
    // only the boards that follow go beside a block; schematics and plots start the rows below
    for (let j = i; j < units.length && !startsBlock(units[j]) && !isSch(units[j]); j++) run.push(units[j]);
    const bw0 = stacks.reduce((a, u) => a + u.span * colW + (u.span - 1) * gap, 0) + gap * (stacks.length - 1);
    const maxBw = W - colW * 1.5 - gap;
    if (W < 900) {
      // phones / small tablets: the block's stacks go full width, one (phone) or two (tablet) per row
      const per = W < 600 ? 1 : 2;
      for (let q = 0; q < stacks.length; q += per) {
        const grp = stacks.slice(q, q + per);
        const { Hb } = blockGeom(grp, W);
        drawBlock(grp, 0, W, y, Hb);
        y += Hb + gap;
      }
      continue;
    }
    if (maxBw < colW || !run.length) {
      // nothing to put beside it: the block on its own (capped)
      const bw = Math.min(W, run.length ? W : Math.min(W, bw0 * 1.4));
      const { Hb } = blockGeom(stacks, bw);
      drawBlock(stacks, (W - bw) / 2, bw, y, Hb);
      y += Hb + gap;
      continue;
    }
    // Beside a block, each unit (a board's front/back pair) gets a row of its own, at its natural
    // proportions. For each count k of units beside it, solve the block width so both sides end
    // level exactly -> nothing is ever cropped. Pick the k whose width is closest to the set size.
    const hb = (w: number) => blockGeom(stacks, w).Hb;
    const a1 = (hb(bw0 * 1.1) - hb(bw0 * 0.9)) / (bw0 * 0.2);
    const b1 = hb(bw0) - a1 * bw0;
    // A unit beside a block is laid side by side, or (for a pair of wide images) top-and-bottom.
    // Its width at row height h is alpha*h + beta, so each row and the whole column stay linear.
    type Lay = { u: Unit; st: boolean };
    const alpha = (l: Lay) => (l.st ? 1 / l.u.idx.reduce((q, kk) => q + 1 / r(kk), 0) : aspect(l.u));
    const beta = (l: Lay) => (l.st ? -gap * (l.u.idx.length - 1) * alpha(l) : gap * (l.u.idx.length - 1));
    const canStack = (u: Unit) => u.idx.length === 2 && u.idx.every((kk) => r(kk) >= 0.9);
    let best = { cost: Infinity, bw: Math.min(bw0, maxBw), k: 0, rows: [] as Lay[][] };
    // fallback if every arrangement breaks a hard rule
    let bestAny = { cost: Infinity, bw: Math.min(bw0, maxBw), k: 0, rows: [] as Lay[][] };
    const maxBw2 = W - colW * 1.1 - gap;
    const splits = (us: Unit[]): Unit[][][] => {
      if (!us.length) return [[]];
      const out: Unit[][][] = [];
      for (let q = 1; q <= Math.min(3, us.length); q++)
        for (const rest of splits(us.slice(q))) out.push([us.slice(0, q), ...rest]);
      return out;
    };
    const stackings = (row: Unit[]): Lay[][] => {
      let out: Lay[][] = [[]];
      for (const u of row) {
        const next: Lay[][] = [];
        for (const o of out) {
          next.push([...o, { u, st: false }]);
          if (canStack(u)) next.push([...o, { u, st: true }]);
        }
        out = next;
      }
      return out;
    };
    // boards of the same shape (e.g. two PA boards) are drawn the same size
    const twins = (rows: Lay[][], imgH: number[]) => {
      const ls = rows.flat();
      let c = 0;
      for (let p = 0; p < ls.length; p++)
        for (let q = p + 1; q < ls.length; q++) {
          const ra = r(ls[p].u.idx[0]), rb = r(ls[q].u.idx[0]);
          if (Math.abs(Math.log(ra / rb)) < Math.log(1.05) && Math.abs(Math.log(imgH[p] / imgH[q])) > 0.1) c += 100;
        }
      return c;
    };
    for (let k = 1; k <= Math.min(run.length, 6); k++) {
      for (const split of splits(run.slice(0, k))) {
        // every combination of side-by-side / stacked for the units in each row
        let combos: Lay[][][] = [[]];
        for (const row of split) {
          const next: Lay[][][] = [];
          for (const c of combos) for (const lr of stackings(row)) next.push([...c, lr]);
          combos = next;
          if (combos.length > 256) break;
        }
        for (const rows of combos) {
          if (rows.length !== split.length) continue;
          const A = rows.map((row) => row.reduce((q, l) => q + alpha(l), 0));
          const B = rows.map((row) => row.reduce((q, l) => q + beta(l), 0) + gap * (row.length - 1));
          const S = A.reduce((acc, x) => acc + 1 / x, 0);
          const c0 = rows.reduce((acc, _r, m) => acc + (W - gap - B[m]) / A[m], 0) + gap * (rows.length - 1);
          const bw = (c0 - b1) / (a1 + S);
          if (!(bw >= colW * 0.8) || bw > maxBw2) continue;
          // a block stays close to the size you set (75-140%); the rows beside it adapt instead
          const outside = bw < bw0 * 0.75 || bw > bw0 * 1.4;
          const rw = W - bw - gap;
          const hs = rows.map((_r, m) => (rw - B[m]) / A[m]);
          // judge sizes per image: a stacked image is about half its row's height
          const imgH = rows.flatMap((row, m) => row.map((l) => (l.st ? (hs[m] - gap) / 2 : hs[m])));
          const vis = rows.flatMap((row) => row.map((l) => Math.sqrt(r(l.u.idx[0])))).map((q, m) => q * imgH[m]);
          const leftover = run.slice(k);
          const leftShort = leftover.length > 0 && W / leftover.reduce((acc, u) => acc + aspect(u), 0) > rowH * 1.6;
          const cost =
            10 * Math.abs(Math.log(bw / (bw0 * 0.88))) + 15 * Math.max(0, Math.log(bw / (bw0 * 0.88))) +
            25 * leftover.length +
            (leftShort ? 2 : 0) +
            6 * Math.log(Math.max(...vis) / Math.min(...vis)) +
            Math.abs(Math.log(imgH.reduce((q, h) => q + h, 0) / imgH.length / (rowH * 1.25))) +
            (outside ? 20 : 0) +
            imgH.reduce((acc, h) => acc + 6 * Math.max(0, Math.log(rowH / h)) + 3 * Math.max(0, Math.log(h / (rowH * 2.0))), 0) +
            0.3 * rows.flat().filter((l) => l.st).length +
            twins(rows, imgH) +
            // the boards beside a block keep at least about a third of the width
            10 * Math.max(0, Math.log((W * 0.36) / rw));
          // hard rules: no normal board blown up, no pair stranded alone on a full-width row
          const bad = Math.max(...imgH) > rowH * 2.1 || leftShort || Math.max(...vis) > Math.min(...vis) * 1.8;
          if (cost < bestAny.cost) bestAny = { cost, bw, k, rows };
          if (!bad && cost < best.cost) best = { cost, bw, k, rows };
        }
      }
    }
    if (!best.k) best = bestAny;
    const { bw, k } = best;
    if (!k) {
      // nothing fits beside it: the block on its own, centred, at its set size
      const bwn = Math.min(W, bw0);
      const Hn = hb(bwn);
      drawBlock(stacks, (W - bwn) / 2, bwn, y, Hn);
      y += Hn + gap;
      continue;
    }
    const H = hb(bw);
    const bx = left ? 0 : W - bw;
    drawBlock(stacks, bx, bw, y, H);
    const rx = left ? bw + gap : 0;
    const rw = W - bw - gap;
    let yy = y;
    best.rows.forEach((row, m) => {
      const A = row.reduce((q, l) => q + alpha(l), 0);
      const B = row.reduce((q, l) => q + beta(l), 0) + gap * (row.length - 1);
      const h = m === best.rows.length - 1 ? y + H - yy : (rw - B) / A;
      let xx = rx;
      row.forEach((l, q) => {
        const uw = q === row.length - 1 ? rx + rw - xx : alpha(l) * h + beta(l);
        if (l.st) {
          let sy = yy;
          l.u.idx.forEach((kk, t) => {
            const ih = t === l.u.idx.length - 1 ? yy + h - sy : uw / r(kk);
            boxes.push({ index: kk, x: xx, y: sy, width: uw, height: ih });
            sy += ih + gap;
          });
        } else expand(l.u, xx, yy, uw, h);
        xx += uw + gap;
      });
      yy += h + gap;
    });
    i += k;
    y += H + gap;
    left = !left;
  }
  boxes.sort((a, b) => a.index - b.index);
  return { boxes, height: Math.max(0, y - gap) };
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
    const s = Math.min(cols, Math.max(1, Math.round(spans[k] ?? 1)));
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
  // Tile sizes and grouping only apply to Masonry; Rows and Grid stay plain and even.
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
