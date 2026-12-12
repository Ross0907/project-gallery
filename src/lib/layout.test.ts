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

describe("masonryLayout", () => {
  it("balances column heights", () => {
    const ratios = [0.5, 2, 2, 2, 2, 0.5, 1, 1, 1];
    const { boxes } = masonryLayout(ratios, W, 300, GAP);
    const bottoms = new Map<number, number>();
    boxes.forEach((b) => bottoms.set(b.x, Math.max(bottoms.get(b.x) ?? 0, b.y + b.height)));
    const vals = [...bottoms.values()];
    const colW = boxes[0].width;
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThan(colW * 2);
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
  it("masonry: a large tile spans two columns without overlapping", () => {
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

describe("masonry units (front/back kept together)", () => {
  it("a normal pair sits side by side on one row; a large pair stacks", () => {
    const r = [1.8, 1.8, 1.3, 1.3, 1.5, 1.5, 1.4];
    const g = ["wired", "wired", "afe", "afe", "hat", "hat", "x"];
    const { boxes } = masonryLayout(r, 1000, 230, 10, [2, 2, 1, 1, 1, 1, 1], g);
    // large pair: same x, second directly below the first
    expect(boxes[1].x).toBeCloseTo(boxes[0].x);
    expect(boxes[1].y).toBeCloseTo(boxes[0].y + boxes[0].height + 10);
    // normal pairs: same row, adjacent
    for (const [a, b] of [[2, 3], [4, 5]]) {
      expect(boxes[b].y).toBeCloseTo(boxes[a].y);
      expect(boxes[b].height).toBeCloseTo(boxes[a].height);
      expect(boxes[b].x).toBeCloseTo(boxes[a].x + boxes[a].width + 10);
    }
  });
});
