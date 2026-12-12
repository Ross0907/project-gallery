import { useMemo, useState } from "react";
import { ImageIcon } from "lucide-react";
import GalleryLayout from "@/components/GalleryLayout";
import Lightbox from "@/components/Lightbox";
import ViewControls from "@/components/ViewControls";
import ContactLinks from "@/components/ContactLinks";
import PublicPdfs, { usePublicPdfs } from "@/components/PublicPdfs";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { groupsOf, spansOf, tileSrc, useAspectRatios, useViewPrefs, type GalleryItem } from "@/lib/gallery";

export default function PublicGallery() {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [prefs, setPrefs] = useViewPrefs();

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["gallery-items-public"],
    queryFn: async () => {
      // select("*") so optional columns (width/height) are picked up when present
      // without breaking on databases that don't have them yet.
      const { data, error } = await supabase
        .from("gallery_items")
        .select("*")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return data as GalleryItem[];
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: pdfs = [] } = usePublicPdfs();
  const { ratios, report } = useAspectRatios(items);
  const spans = useMemo(() => spansOf(items), [items]);
  const groups = useMemo(() => groupsOf(items), [items]);

  return (
    <div className="min-h-screen bg-background overflow-x-hidden">
      <div className="w-full px-3 sm:px-4 md:px-6 py-8 sm:py-12 md:py-16">
        <div className="mb-6 sm:mb-8 md:mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Project Gallery</h1>
            <p className="text-muted-foreground text-xs sm:text-sm mt-1">
              Roshan Tripathy — selected work and project documentation.
            </p>
            <ContactLinks className="mt-3" />
            {pdfs.length > 0 && (
              <a href="#documents" className="inline-block mt-2 text-xs text-muted-foreground hover:text-foreground underline underline-offset-4">
                Documents ({pdfs.length}) ↓
              </a>
            )}
          </div>
          {items.length > 0 && <ViewControls prefs={prefs} onChange={setPrefs} />}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
            {[...Array(10)].map((_, i) => (
              <div key={i} className="h-32 sm:h-48 rounded-lg bg-secondary animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-24 text-muted-foreground">
            <ImageIcon className="w-14 h-14 mx-auto mb-4 opacity-20" />
            <p className="text-lg">No images yet</p>
          </div>
        ) : (
          <>
            <GalleryLayout
              items={items}
              ratios={ratios}
              mode={prefs.mode}
              size={prefs.size}
              gap={prefs.gap}
              spans={spans}
              groups={groups}
              getKey={(item) => item.id}
              renderTile={(item, index) => (
                <button
                  type="button"
                  className="gallery-tile group"
                  onClick={() => setLightboxIndex(index)}
                  aria-label={`Open ${item.title}`}
                >
                  <img
                    src={tileSrc(item)}
                    alt={item.title}
                    loading={index < 12 ? "eager" : "lazy"}
                    {...{ fetchpriority: index < 6 ? "high" : "auto" }}
                    decoding="async"
                    draggable={false}
                    onLoad={(e) => report(item.id, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
                  />
                  <div className="gallery-caption">
                    <p className="font-medium text-xs sm:text-sm text-white truncate">{item.title}</p>
                    {item.description && (
                      <p className="text-white/70 text-[10px] sm:text-xs mt-0.5 line-clamp-2">{item.description}</p>
                    )}
                  </div>
                </button>
              )}
            />
            <p className="text-muted-foreground text-[10px] sm:text-xs mt-6 sm:mt-8">
              Click any image to enlarge — use arrow keys or buttons to navigate.
            </p>
          </>
        )}

        <PublicPdfs pdfs={pdfs} />

        <footer className="mt-12 border-t border-border pt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Get in touch</p>
          <ContactLinks />
        </footer>
      </div>

      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </div>
  );
}
