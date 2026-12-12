import { FileText, ExternalLink } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

interface PublicPdf {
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

export default function PublicPdfs({ pdfs }: { pdfs: PublicPdf[] }) {
  if (!pdfs.length) return null;
  return (
    <section id="documents" className="mt-10 sm:mt-14 scroll-mt-6">
      <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-foreground">Documents</h2>
      <p className="text-muted-foreground text-xs sm:text-sm mt-1">Reports, schematics and certificates — opens in your browser.</p>
      <div className="mt-4 grid gap-2 sm:gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {pdfs.map((pdf) => (
          <a
            key={pdf.id}
            href={pdf.public_url}
            target="_blank"
            rel="noopener noreferrer"
            className="surface rounded-xl p-3 sm:p-4 card-hover group flex items-center gap-3"
          >
            <div className="w-10 h-10 rounded-lg bg-destructive/10 border border-destructive/20 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-destructive" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-foreground text-sm font-medium truncate" title={pdf.title}>
                {pdf.title}
              </p>
              <p className="text-muted-foreground text-xs mt-0.5">
                PDF{pdf.file_size ? ` · ${formatSize(pdf.file_size)}` : ""} · {formatDate(pdf.created_at)}
              </p>
            </div>
            <ExternalLink className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors shrink-0" />
          </a>
        ))}
      </div>
    </section>
  );
}
