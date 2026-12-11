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

const DEFAULT_PREFS: ViewPrefs = { mode: "justified", size: 240, gap: 8 };

/** Layout preferences, remembered per browser. */
export function useViewPrefs(key = "gallery-view") {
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
