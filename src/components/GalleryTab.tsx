import { useState, useRef, useCallback, useEffect } from "react";
import {
  Upload,
  ExternalLink,
  Trash2,
  ImageIcon,
  Pencil,
  ArrowUpDown,
  RefreshCw,
  Crop,
  Maximize2,
  Copy,
} from "lucide-react";
import CropResizeDialog from "@/components/CropResizeDialog";
import GalleryLayout from "@/components/GalleryLayout";
import Lightbox from "@/components/Lightbox";
import ReorderBoard from "@/components/ReorderBoard";
import ViewControls from "@/components/ViewControls";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { groupsOf, makeThumbnail, measureImage, spansOf, tileSrc, useAspectRatios, useViewPrefs, type GalleryItem } from "@/lib/gallery";

const BUCKET = "gallery-images";
const MAX_BYTES = 10 * 1024 * 1024;
type ItemPatch = Partial<Omit<GalleryItem, "id">> & { user_id?: string | null };
/** Columns added by optional migrations (size + thumbnail). */
type Extra = Pick<ItemPatch, "width" | "height" | "thumb_url">;

/**
 * Optional columns come from later migrations. Write them when the database
 * has them, and quietly retry without them when it doesn't.
 */
let extraColumns: boolean | null = null;
const isMissingColumn = (err: { message?: string; code?: string } | null) =>
  !!err && (err.code === "PGRST204" || /column .*(width|height|thumb_url)/i.test(err.message ?? ""));

async function writeItem(kind: "insert" | "update", payload: ItemPatch, extra: Extra, id?: string) {
  const run = (p: ItemPatch) =>
    kind === "insert"
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        supabase.from("gallery_items").insert(p as any)
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        supabase.from("gallery_items").update(p as any).eq("id", id!);
  if (Object.keys(extra).length && extraColumns !== false) {
    const { error } = await run({ ...payload, ...extra });
    if (!error) {
      extraColumns = true;
      return;
    }
    if (!isMissingColumn(error)) throw error;
    extraColumns = false;
  }
  const { error } = await run(payload);
  if (error) throw error;
}

/** Storage path of an item's thumbnail, derived from its public URL. */
const thumbPathOf = (item: Pick<GalleryItem, "thumb_url">) =>
  item.thumb_url?.split(`/${"gallery-images"}/`)[1]?.split("?")[0] ?? null;

/** Measure + thumbnail + upload the thumbnail. Never throws: a missing thumbnail just means tiles use the original. */
async function prepareExtras(file: Blob, baseName: string): Promise<Extra> {
  const extra: Extra = {};
  const dims = await measureImage(file).catch(() => null);
  if (dims) Object.assign(extra, dims);
  const thumb = await makeThumbnail(file);
  if (thumb) {
    const path = `thumbs/${baseName.replace(/\.[^.]+$/, "")}.webp`;
    const { error } = await supabase.storage
      .from("gallery-images")
      .upload(path, thumb, { contentType: "image/webp", cacheControl: "31536000" });
    if (!error) extra.thumb_url = supabase.storage.from("gallery-images").getPublicUrl(path).data.publicUrl;
  }
  return extra;
}

const randomName = (ext: string) => `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

export default function GalleryTab() {
  const [dragging, setDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [editItem, setEditItem] = useState<GalleryItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editSection, setEditSection] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<GalleryItem | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [cropItem, setCropItem] = useState<GalleryItem | null>(null);
  const [cropSaving, setCropSaving] = useState(false);
  const [prefs, setPrefs] = useViewPrefs();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["gallery-items"] });
    queryClient.invalidateQueries({ queryKey: ["gallery-items-public"] });
  }, [queryClient]);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["gallery-items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("gallery_items").select("*").order("sort_order", { ascending: true });
      if (error) throw error;
      return data as GalleryItem[];
    },
  });

  const { ratios, report } = useAspectRatios(items);

  // Backfill stored dimensions for older images so the public layout never jumps.
  const backfilled = useRef(new Set<string>());
  useEffect(() => {
    if (!items.length || !("width" in items[0])) return; // migration not applied
    const hasThumbCol = "thumb_url" in items[0];
    const missing = items.filter(
      (i) => (!i.width || !i.height || (hasThumbCol && !i.thumb_url)) && !backfilled.current.has(i.id)
    );
    if (!missing.length) return;
    let cancelled = false;
    (async () => {
      let changed = false;
      for (const it of missing) {
        if (cancelled) return;
        backfilled.current.add(it.id);
        try {
          const blob = await fetch(it.public_url).then((r) => r.blob());
          const extra = await prepareExtras(blob, it.storage_path || `${it.id}.png`);
          if (!hasThumbCol) delete extra.thumb_url;
          if (it.thumb_url) delete extra.thumb_url;
          if (Object.keys(extra).length)
            await supabase.from("gallery_items").update(extra).eq("id", it.id);
          changed = true;
        } catch {
          /* leave for next time */
        }
      }
      if (changed && !cancelled) refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [items, refresh]);

  const deleteMutation = useMutation({
    mutationFn: async (item: GalleryItem) => {
      const paths = [item.storage_path, thumbPathOf(item)].filter(Boolean) as string[];
      if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
      const { error } = await supabase.from("gallery_items").delete().eq("id", item.id);
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      toast.success("Image deleted");
    },
    onError: () => toast.error("Failed to delete image"),
  });

  const editMutation = useMutation({
    mutationFn: async ({
      id,
      title,
      description,
      section,
    }: {
      id: string;
      title: string;
      description: string;
      section: string;
    }) => {
      const { error } = await supabase
        .from("gallery_items")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .update({ title, description, section: section.trim() || null } as any)
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      toast.success("Saved");
      setEditItem(null);
    },
    onError: () => toast.error("Failed to save changes"),
  });

  const saveOrderMutation = useMutation({
    mutationFn: async (ordered: GalleryItem[]) => {
      // Only touch rows whose position or size actually changed.
      const before = new Map(items.map((it) => [it.id, it]));
      const changed = ordered
        .map((item, index) => ({ item, sort: index + 1 }))
        .filter(
          ({ item, sort }) =>
            item.sort_order !== sort ||
            (before.get(item.id)?.span ?? 1) !== (item.span ?? 1) ||
            (before.get(item.id)?.section ?? null) !== (item.section ?? null)
        );
      const results = await Promise.all(
        changed.map(({ item, sort }) => {
          const old = before.get(item.id);
          const patch: Record<string, unknown> = { sort_order: sort };
          if ((old?.span ?? 1) !== (item.span ?? 1)) patch.span = item.span ?? 1;
          if ((old?.section ?? null) !== (item.section ?? null)) patch.section = item.section ?? null;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return supabase.from("gallery_items").update(patch as any).eq("id", item.id);
        })
      );
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
      return changed.length;
    },
    onMutate: async (ordered) => {
      // Optimistic: show the new order immediately.
      await queryClient.cancelQueries({ queryKey: ["gallery-items"] });
      const prev = queryClient.getQueryData<GalleryItem[]>(["gallery-items"]);
      queryClient.setQueryData(
        ["gallery-items"],
        ordered.map((it, i) => ({ ...it, sort_order: i + 1 }))
      );
      return { prev };
    },
    onSuccess: (n) => {
      toast.success(n ? `Layout saved (${n} changed)` : "Nothing changed");
      setReorderMode(false);
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(["gallery-items"], ctx.prev);
      toast.error("Failed to save order");
    },
    onSettled: refresh,
  });

  const validate = (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast.error(`${file.name}: not an image`);
      return false;
    }
    if (file.size > MAX_BYTES) {
      toast.error(`${file.name}: larger than 10MB`);
      return false;
    }
    return true;
  };

  const uploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(validate);
    if (!files.length) return;
    setUploadProgress({ done: 0, total: files.length });
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // New uploads go to the front, in the order they were picked.
    const minOrder = items.reduce((m, i) => Math.min(m, i.sort_order), 1);
    let ok = 0;
    for (let k = 0; k < files.length; k++) {
      const file = files[k];
      try {
        const fileName = randomName(file.name.split(".").pop() || "png");
        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(fileName, file, { contentType: file.type });
        if (uploadError) throw uploadError;
        const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(fileName);
        await writeItem(
          "insert",
          {
            title: file.name.replace(/\.[^/.]+$/, ""),
            storage_path: fileName,
            public_url: urlData.publicUrl,
            file_name: file.name,
            file_size: file.size,
            user_id: user?.id,
            sort_order: minOrder - files.length + k,
          },
          await prepareExtras(file, fileName)
        );
        ok++;
      } catch (err) {
        console.error(err);
        toast.error(`Upload failed: ${file.name}`);
      }
      setUploadProgress({ done: k + 1, total: files.length });
    }
    setUploadProgress(null);
    refresh();
    if (ok) toast.success(ok === 1 ? "Image uploaded" : `${ok} images uploaded`);
  };

  const swapImage = async (item: GalleryItem, file: Blob, name: string, type: string) => {
    const old = [item.storage_path, thumbPathOf(item)].filter(Boolean) as string[];
    if (old.length) await supabase.storage.from(BUCKET).remove(old);
    const fileName = randomName(name.split(".").pop() || "png");
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(fileName, file, { contentType: type });
    if (uploadError) throw uploadError;
    const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(fileName);
    await writeItem(
      "update",
      { storage_path: fileName, public_url: urlData.publicUrl, file_name: name, file_size: file.size },
      await prepareExtras(file, fileName),
      item.id
    );
    refresh();
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const item = items.find((i) => i.id === replacingId);
    e.target.value = "";
    if (!file || !item || !validate(file)) {
      setReplacingId(null);
      return;
    }
    try {
      await swapImage(item, file, file.name, file.type);
      toast.success("Image replaced");
    } catch (err) {
      console.error(err);
      toast.error("Failed to replace image");
    } finally {
      setReplacingId(null);
    }
  };

  const triggerReplace = (item: GalleryItem) => {
    setReplacingId(item.id);
    setTimeout(() => replaceInputRef.current?.click(), 0);
  };

  const handleCropSave = async (blob: Blob) => {
    if (!cropItem) return;
    setCropSaving(true);
    try {
      await swapImage(cropItem, blob, randomName("png"), "image/png");
      toast.success("Image updated");
      setCropItem(null);
    } catch (err) {
      console.error(err);
      toast.error("Failed to save cropped image");
    } finally {
      setCropSaving(false);
    }
  };

  const openEdit = (item: GalleryItem) => {
    setEditItem(item);
    setEditTitle(item.title);
    setEditDesc(item.description || "");
    setEditSection(item.section || "");
  };

  const copyLink = async (item: GalleryItem) => {
    try {
      await navigator.clipboard.writeText(item.public_url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy link");
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
  };

  const uploading = uploadProgress !== null;

  if (reorderMode) {
    return (
      <ReorderBoard
        items={items}
        prefs={prefs}
        saving={saveOrderMutation.isPending}
        onSave={(ordered) => saveOrderMutation.mutate(ordered)}
        onCancel={() => setReorderMode(false)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <input ref={replaceInputRef} type="file" accept="image/*" className="hidden" onChange={handleReplaceFile} />

      {/* Upload Zone */}
      <div
        className={`upload-zone rounded-xl px-6 py-8 text-center cursor-pointer ${dragging ? "dragging" : ""}`}
        onDrop={onDrop}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onClick={() => !uploading && fileInputRef.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) uploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
            {uploading ? (
              <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            ) : (
              <Upload className="w-5 h-5 text-primary" />
            )}
          </div>
          <div>
            <p className="text-foreground font-medium">
              {uploading
                ? `Uploading ${uploadProgress.done + 1 > uploadProgress.total ? uploadProgress.total : uploadProgress.done + 1} of ${uploadProgress.total}…`
                : "Drop images here or click to browse"}
            </p>
            <p className="text-muted-foreground text-sm mt-1">
              Multiple files OK · PNG, JPG, GIF, WEBP, SVG · up to 10MB each · new images go first
            </p>
          </div>
          {uploading && (
            <div className="h-1 w-48 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${(uploadProgress.done / uploadProgress.total) * 100}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Toolbar */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => setReorderMode(true)} className="gap-2" disabled={items.length < 2}>
              <ArrowUpDown className="w-4 h-4" />
              Rearrange
            </Button>
            <span className="text-xs text-muted-foreground">
              {items.length} image{items.length === 1 ? "" : "s"} · preview matches the public page
            </span>
          </div>
          <ViewControls prefs={prefs} onChange={setPrefs} />
        </div>
      )}

      {/* Gallery */}
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-44 rounded-lg bg-secondary animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <ImageIcon className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>No images uploaded yet</p>
        </div>
      ) : (
        <GalleryLayout
          items={items}
          ratios={ratios}
          mode={prefs.mode}
          size={prefs.size}
          gap={prefs.gap}
          spans={spansOf(items)}
          groups={groupsOf(items)}
          getKey={(item) => item.id}
          renderTile={(item, index) => (
            <div className="gallery-tile group cursor-default">
              <img
                src={tileSrc(item)}
                alt={item.title}
                loading={index < 12 ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
                onLoad={(e) => report(item.id, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
              />
              <button
                type="button"
                className="absolute inset-0 cursor-zoom-in"
                aria-label={`Preview ${item.title}`}
                onClick={() => setLightboxIndex(index)}
              />
              <span className="reorder-pos">{index + 1}</span>
              {replacingId === item.id && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <RefreshCw className="h-6 w-6 animate-spin text-white" />
                </div>
              )}
              {/* Hover actions */}
              <div className="tile-actions">
                <TileAction label="Edit title & description" onClick={() => openEdit(item)}>
                  <Pencil className="h-3.5 w-3.5" />
                </TileAction>
                <TileAction label="Copy link" onClick={() => copyLink(item)}>
                  <Copy className="h-3.5 w-3.5" />
                </TileAction>
                <TileAction label="Replace image" onClick={() => triggerReplace(item)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </TileAction>
                <TileAction label="Crop / resize" onClick={() => setCropItem(item)}>
                  <Crop className="h-3.5 w-3.5" />
                </TileAction>
                <TileAction label="Open original" href={item.public_url}>
                  <ExternalLink className="h-3.5 w-3.5" />
                </TileAction>
                <TileAction label="Delete" danger onClick={() => setDeleteTarget(item)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </TileAction>
              </div>
              <div className="gallery-caption">
                <p className="font-medium text-xs sm:text-sm text-white truncate">{item.title}</p>
                {item.description ? (
                  <p className="text-white/70 text-[10px] sm:text-xs mt-0.5 line-clamp-2">{item.description}</p>
                ) : (
                  <p className="text-white/40 text-[10px] italic mt-0.5">No description</p>
                )}
              </div>
              <Maximize2 className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 text-white opacity-0 drop-shadow transition-opacity group-hover:opacity-70" />
            </div>
          )}
        />
      )}

      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}

      {/* Edit dialog */}
      <Dialog open={!!editItem} onOpenChange={(o) => !o && setEditItem(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit image details</DialogTitle>
          </DialogHeader>
          {editItem && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (editTitle.trim())
                  editMutation.mutate({
                    id: editItem.id,
                    title: editTitle.trim(),
                    description: editDesc,
                    section: editSection,
                  });
              }}
            >
              <img src={tileSrc(editItem)} alt="" className="max-h-48 w-full rounded-md object-contain bg-secondary" />
              <div className="space-y-1.5">
                <Label htmlFor="edit-title">Title</Label>
                <Input id="edit-title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} autoFocus />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-section">Section</Label>
                <Input
                  id="edit-section"
                  list="edit-section-options"
                  value={editSection}
                  onChange={(e) => setEditSection(e.target.value)}
                  placeholder="Project heading this image is grouped under"
                />
                <datalist id="edit-section-options">
                  {[...new Set(items.map((i) => i.section).filter(Boolean))].map((sec) => (
                    <option key={sec as string} value={sec as string} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-desc">Description</Label>
                <Textarea
                  id="edit-desc"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  placeholder="Add a description…"
                  className="min-h-[90px]"
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditItem(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!editTitle.trim() || editMutation.isPending}>
                  {editMutation.isPending ? "Saving…" : "Save"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete image?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete{" "}
              <span className="font-medium text-foreground">"{deleteTarget?.title}"</span> and remove it from storage.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget);
                setDeleteTarget(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {cropItem && (
        <CropResizeDialog
          open={!!cropItem}
          onClose={() => setCropItem(null)}
          imageUrl={cropItem.public_url}
          onSave={handleCropSave}
          saving={cropSaving}
        />
      )}
    </div>
  );
}

function TileAction({
  label,
  onClick,
  href,
  danger,
  children,
}: {
  label: string;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  const cls = `tile-action ${danger ? "hover:!bg-destructive" : ""}`;
  if (href)
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls} title={label} aria-label={label}>
        {children}
      </a>
    );
  return (
    <button type="button" className={cls} title={label} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}
