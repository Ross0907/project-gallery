import { useCallback, useEffect, useMemo, useState } from "react";
import type { LayoutMode } from "./layout";

export interface GalleryItem {
  id: string;
  title: string;
  description: string | null;
  storage_path?: string;
  public_url: string;
  file_name: string;
  file_size: number | null;
  created_at: string;
  sort_order: number;
  /** Pixel size, stored so layouts are stable before images load. Optional until the migration is applied. */
  width?: number | null;
  height?: number | null;
  /** Small WebP used for tiles; the original is only loaded in the viewer. */
  thumb_url?: string | null;
  /** 2 = shown large (spans two columns / its own row). */
  span?: number | null;
  /** Project section heading; consecutive items with the same section are laid out together. */
  section?: string | null;
}

/**
 * Which images belong together as one unit: a board's views (titles that differ only by
 * "(top side)" / "(bottom side)" / "(top)" / "(bottom)"), identical titles, and all
 * schematics of a section.
 */
export function groupKeyOf(item: Pick<GalleryItem, "title" | "section">): string {
  const t = item.title.trim();
  if (/schematic/i.test(t)) return `${item.section ?? ""}::schematics`;
  return t
    .replace(/\s*\((top|bottom|front|back|wide|isometric|compact)( side)?\)\s*$/i, "")
    .replace(/\s*[—–-]\s*3D render\s*$/i, "")
    .toLowerCase();
}
/**
 * Unit keys for a list. A project's loose single images (no front/back partner, not large)
 * are joined into one unit too, so they sit together in a row instead of scattering.
 */
export function groupsOf(items: Pick<GalleryItem, "title" | "section" | "span">[]): string[] {
  const keys = items.map(groupKeyOf);
  const count = new Map<string, number>();
  keys.forEach((k) => count.set(k, (count.get(k) ?? 0) + 1));
  return keys.map((k, i) => {
    const it = items[i];
    if (it.section && count.get(k) === 1 && (it.span ?? 1) <= 1) return `${it.section}::misc`;
    return k;
  });
}

export const sectionsOf = (items: Pick<GalleryItem, "section">[]) => items.map((it) => it.section?.trim() || null);

export const spansOf = (items: Pick<GalleryItem, "span">[]) =>
  items.map((it) => Math.min(5, Math.max(1, Math.round(Number(it.span ?? 1) * 2) / 2)));

/** What tiles should load: the small thumbnail when there is one. */
export const tileSrc = (item: Pick<GalleryItem, "thumb_url" | "public_url">) => item.thumb_url || item.public_url;

/** Downscale an image to a WebP thumbnail (longest edge `max` px). */
export async function makeThumbnail(src: Blob, max = 1200): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(src);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k);
    const h = Math.round(bmp.height * k);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.8));
    return out && out.type === "image/webp" ? out : null;
  } catch {
    return null; // e.g. SVG or unsupported format: tiles fall back to the original
  }
}

export const DEFAULT_RATIO = 1.5;

/** Read an image's natural size from a File/Blob or URL. */
export function measureImage(src: Blob | string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = typeof src === "string" ? src : URL.createObjectURL(src);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      if (typeof src !== "string") URL.revokeObjectURL(url);
    };
    img.onerror = (e) => {
      if (typeof src !== "string") URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

/**
 * Aspect ratio per item: stored width/height when present, otherwise
 * measured from the <img> as it loads (tiles call `report`).
 */
export function useAspectRatios(items: GalleryItem[]) {
  const [measured, setMeasured] = useState<Record<string, number>>({});

  const report = useCallback((id: string, w: number, h: number) => {
    if (!w || !h) return;
    const r = w / h;
    setMeasured((m) => (Math.abs((m[id] ?? 0) - r) < 0.001 ? m : { ...m, [id]: r }));
  }, []);

  const ratioOf = useCallback(
    (item: GalleryItem) => {
      if (item.width && item.height) return item.width / item.height;
      return measured[item.id] ?? DEFAULT_RATIO;
    },
    [measured]
  );

  const ratios = useMemo(() => items.map(ratioOf), [items, ratioOf]);
  return { ratios, report };
}

export interface ViewPrefs {
  mode: LayoutMode;
  size: number;
  gap: number;
}

const DEFAULT_PREFS: ViewPrefs = { mode: "masonry", size: 160, gap: 6 };

/** Layout preferences, remembered per browser. */
export function useViewPrefs(key = "gallery-view-v2") {
  const [prefs, setPrefs] = useState<ViewPrefs>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
    } catch {
      /* ignore */
    }
    return DEFAULT_PREFS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  }, [key, prefs]);

  const update = useCallback((patch: Partial<ViewPrefs>) => setPrefs((p) => ({ ...p, ...patch })), []);
  return [prefs, update] as const;
}
