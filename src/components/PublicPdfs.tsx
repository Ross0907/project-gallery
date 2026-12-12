import { useEffect, useRef, useState } from "react";
import { FileText, ExternalLink } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface PublicPdf {
  id: string;
  title: string;
  public_url: string;
  file_size: number | null;
  created_at: string;
}

const formatSize = (bytes: number | null) => {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", year: "numeric" });

/** PDFs the owner marked public in admin. Row-level security only returns public ones to visitors. */
export function usePublicPdfs() {
  return useQuery({
    queryKey: ["hosted-pdfs-public"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hosted_pdfs")
        .select("id, title, public_url, file_size, created_at")
        .eq("is_public", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as PublicPdf[];
    },
    staleTime: 5 * 60 * 1000,
  });
}

// first-page previews, rendered once per session; pdf.js loads only when the Documents tab is opened
const previewCache = new Map<string, Promise<string>>();

async function renderFirstPage(url: string, width: number): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  // range requests: only the bytes needed for page 1 are downloaded, even for large files
  const doc = await pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: true }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    doc.destroy();
  }
}

function PdfPreview({ url, title }: { url: string; title: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        const w = Math.min(900, Math.round(el.clientWidth * (window.devicePixelRatio || 1)));
        if (!previewCache.has(url)) previewCache.set(url, renderFirstPage(url, Math.max(300, w)));
        previewCache
          .get(url)!
          .then((d) => alive && setSrc(d))
          .catch(() => {
            previewCache.delete(url);
            if (alive) setFailed(true);
          });
      },
      { rootMargin: "300px" }
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [url]);

  return (
    <div ref={ref} className="relative aspect-[1/1.294] w-full overflow-hidden rounded-t-xl bg-secondary">
      {src ? (
        <img src={src} alt={`First page of ${title}`} className="absolute inset-0 h-full w-full object-contain object-top bg-white" draggable={false} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <FileText className={`w-10 h-10 text-muted-foreground/40 ${failed ? "" : "animate-pulse"}`} />
        </div>
      )}
    </div>
  );
}

export default function PublicPdfs({ pdfs, loading }: { pdfs: PublicPdf[]; loading?: boolean }) {
  if (loading)
    return (
      <div className="grid gap-3 sm:gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
        {[...Array(6)].map((_, i) => (
          <div key={i} className="aspect-[1/1.45] rounded-xl bg-secondary animate-pulse" />
        ))}
      </div>
    );
  if (!pdfs.length)
    return (
      <div className="text-center py-24 text-muted-foreground">
        <FileText className="w-14 h-14 mx-auto mb-4 opacity-20" />
        <p className="text-lg">No documents yet</p>
      </div>
    );
  return (
    <div className="grid gap-3 sm:gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
      {pdfs.map((pdf) => (
        <a
          key={pdf.id}
          href={pdf.public_url}
          target="_blank"
          rel="noopener noreferrer"
          className="surface rounded-xl card-hover group flex flex-col overflow-hidden"
          title={`Open ${pdf.title}`}
        >
          <PdfPreview url={pdf.public_url} title={pdf.title} />
          <div className="flex items-start gap-2 p-2.5 sm:p-3">
            <div className="flex-1 min-w-0">
              <p className="text-foreground text-xs sm:text-sm font-medium line-clamp-2">{pdf.title}</p>
              <p className="text-muted-foreground text-[10px] sm:text-xs mt-0.5">
                PDF{pdf.file_size ? ` · ${formatSize(pdf.file_size)}` : ""} · {formatDate(pdf.created_at)}
              </p>
            </div>
            <ExternalLink className="w-3.5 h-3.5 mt-0.5 text-muted-foreground group-hover:text-foreground transition-colors shrink-0" />
          </div>
        </a>
      ))}
    </div>
  );
}
