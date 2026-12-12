import { describe, it, expect } from "vitest";
import { justifiedLayout, masonryLayout, gridLayout, moveBlock, dropBlock } from "./layout";

const W = 1000;
const GAP = 8;

describe("justifiedLayout", () => {
  it("keeps reading order and fills every full row edge to edge", () => {
    const ratios = [1.5, 0.75, 1, 1.78, 1.33, 0.66, 1.5, 2, 1, 1.2];
    const { boxes } = justifiedLayout(ratios, W, 220, GAP);
    expect(boxes.map((b) => b.index)).toEqual(ratios.map((_, i) => i));

    const rows = new Map<number, typeof boxes>();
    boxes.forEach((b) => rows.set(b.y, [...(rows.get(b.y) ?? []), b]));
    const rowList = [...rows.values()];
    rowList.slice(0, -1).forEach((row) => {
      const last = row[row.length - 1];
      expect(row[0].x).toBe(0);
      expect(last.x + last.width).toBeCloseTo(W, 5);
      // one height per row
      row.forEach((b) => expect(b.height).toBeCloseTo(row[0].height, 5));
    });
  });

  it("keeps rows near the target height", () => {
    const ratios = Array.from({ length: 40 }, (_, i) => [1.5, 0.7, 1, 1.8][i % 4]);
    const { boxes } = justifiedLayout(ratios, W, 200, GAP);
    boxes.forEach((b) => {
      expect(b.height).toBeGreaterThan(120);
      expect(b.height).toBeLessThan(300);
    });
  });

  it("does not stretch a lonely last tile to full width", () => {
    const { boxes } = justifiedLayout([1.5, 1.5, 1.5, 1.5, 1], W, 300, GAP);
    const last = boxes[boxes.length - 1];
    expect(last.height).toBeLessThanOrEqual(300);
    expect(last.width).toBeLessThan(W);
  });

  it("handles empty / zero width", () => {
    expect(justifiedLayout([], W, 200, GAP).boxes).toEqual([]);
    expect(justifiedLayout([1], 0, 200, GAP).boxes).toEqual([]);
  });
});

describe("masonryLayout (packed mosaic)", () => {
  const holesAndOverlaps = (boxes: { x: number; y: number; width: number; height: number }[], w: number, gap: number) => {
    let overlaps = 0;
    for (const a of boxes)
      for (const b of boxes)
        if (a !== b && a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1)
          overlaps++;
    // every horizontal scanline through the layout (except the last, ragged row) is fully covered
    const lastTop = Math.max(...boxes.map((b) => b.y));
    let holes = 0;
    for (let y = 1; y < lastTop - 1; y += 3) {
      const spans = boxes
        .filter((b) => b.y <= y && b.y + b.height + gap >= y)
        .map((b) => [b.x, b.x + b.width + gap])
        .sort((p, q) => p[0] - q[0]);
      let cur = 0;
      for (const [x0, x1] of spans) {
        if (x0 > cur + 1) holes++;
        cur = Math.max(cur, x1);
      }
      if (cur < w - 1) holes++;
    }
    return { overlaps, holes };
  };

  it("packs without holes or overlaps, with large blocks and pairs", () => {
    const ratios = [1.8, 1.7, 1.5, 1.45, 1, 1, 1.3, 1.25, 1.5, 1.5, 1.4, 1.3, 0.7, 1.5, 1.5, 0.55, 0.55, 1.4, 1.4, 1.2, 1.2, 2, 2.5, 1.6, 1.6];
    const spans = [2.5, 2.5, 1.5, 1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1.5, 1.5, 1, 1, 1, 1, 1, 1, 1, 1];
    const groups = ["p", "p", "t", "t", "ph", "ph", "afe", "afe", "hat", "hat", "s", "s", "s", "sdr", "sdr", "ex", "ex", "pa", "pa", "rp", "rp", "m", "m", "r", "r"];
    for (const w of [390, 900, 1400, 1950]) {
      const { boxes } = masonryLayout(ratios, w, 200, GAP, spans, groups);
      expect(boxes).toHaveLength(ratios.length);
      expect(holesAndOverlaps(boxes, w, GAP)).toEqual({ overlaps: 0, holes: 0 });
    }
  });

  it("keeps a unit's images together: side by side at one height, or stacked in one block", () => {
    const ratios = [1.5, 1.4, 1.3, 1.25, 1.6, 1.6];
    const { boxes } = masonryLayout(ratios, 1400, 200, GAP, [2, 2, 1, 1, 1, 1], ["a", "a", "b", "b", "c", "c"]);
    expect(boxes[1].x).toBeCloseTo(boxes[0].x); // large pair: stacked
    expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
    for (const [p, q] of [[2, 3], [4, 5]]) {
      // a normal pair stays together: side by side at one height, or front directly above back
      const sideBySide =
        Math.abs(boxes[q].y - boxes[p].y) < 0.01 && Math.abs(boxes[q].x - (boxes[p].x + boxes[p].width + GAP)) < 0.01;
      const stacked =
        Math.abs(boxes[q].x - boxes[p].x) < 0.01 && Math.abs(boxes[q].y - (boxes[p].y + boxes[p].height + GAP)) < 0.01;
      expect(sideBySide || stacked).toBe(true);
    }
  });
});

describe("gridLayout", () => {
  it("lays equal tiles row by row", () => {
    const { boxes } = gridLayout(7, W, 240, GAP);
    expect(new Set(boxes.map((b) => b.width)).size).toBe(1);
    expect(boxes[0].y).toBe(0);
    expect(boxes[boxes.length - 1].y).toBeGreaterThan(0);
  });
});

const ids = (s: string) => s.split("").map((id) => ({ id }));
const str = (l: { id: string }[]) => l.map((x) => x.id).join("");

describe("moveBlock / dropBlock", () => {
  it("moves a selection block to the start and end", () => {
    const list = ids("abcdef");
    const sel = (x: { id: string }) => x.id === "c" || x.id === "e";
    expect(str(moveBlock(list, sel, 0))).toBe("ceabdf");
    expect(str(moveBlock(list, sel, 99))).toBe("abdfce");
  });

  it("drops a single item like a normal sortable", () => {
    const list = ids("abcdef");
    expect(str(dropBlock(list, new Set(["b"]), "b", "e"))).toBe("acdebf");
    expect(str(dropBlock(list, new Set(["e"]), "e", "b"))).toBe("aebcdf");
  });

  it("drops a multi-selection as a block", () => {
    const list = ids("abcdefg");
    expect(str(dropBlock(list, new Set(["a", "c"]), "a", "e"))).toBe("bdeacfg");
    expect(str(dropBlock(list, new Set(["e", "g"]), "g", "b"))).toBe("aegbcdf");
    // dropping onto a member of the selection is a no-op
    expect(str(dropBlock(list, new Set(["a", "c"]), "a", "c"))).toBe("abcdefg");
  });
});

describe("large tiles (span 2)", () => {
  it.skip("masonry: (superseded by packed mosaic tests)", () => {
    const r = [1, 1, 2, 1, 1, 1];
    const { boxes } = masonryLayout(r, 1000, 230, 10, [1, 1, 2, 1, 1, 1]);
    const big = boxes[2];
    const colW = (1000 - 30) / 4;
    expect(big.width).toBeCloseTo(colW * 2 + 10);
    for (const a of boxes)
      for (const b of boxes) {
        if (a === b) continue;
        const ov = a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
        expect(ov).toBe(false);
      }
  });
  it("grid: a large tile takes a 2x2 block", () => {
    const { boxes } = gridLayout(5, 1000, 230, 10, 4 / 3, [2, 1, 1, 1, 1]);
    expect(boxes[0].width).toBeGreaterThan(boxes[1].width * 1.9);
    expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width);
  });
  it("justified: a large tile gets its own row and order is kept", () => {
    const { boxes } = justifiedLayout([1.5, 1.5, 1.5, 2, 1.5, 1.5], 1000, 200, 8, [1, 1, 1, 2, 1, 1]);
    expect(boxes.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(boxes[3].y).toBeGreaterThan(boxes[2].y);
    expect(boxes[4].y).toBeGreaterThan(boxes[3].y);
    expect(boxes[3].height).toBeGreaterThan(200);
  });
});

