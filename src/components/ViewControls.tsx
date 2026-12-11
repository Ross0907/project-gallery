import { Rows3, LayoutDashboard, Grid3x3 } from "lucide-react";
import type { LayoutMode } from "@/lib/layout";
import type { ViewPrefs } from "@/lib/gallery";

const MODES: { id: LayoutMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "justified", label: "Rows", icon: Rows3 },
  { id: "masonry", label: "Masonry", icon: LayoutDashboard },
  { id: "grid", label: "Grid", icon: Grid3x3 },
];

export default function ViewControls({
  prefs,
  onChange,
  compact,
}: {
  prefs: ViewPrefs;
  onChange: (patch: Partial<ViewPrefs>) => void;
  compact?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center rounded-lg bg-secondary p-0.5" role="radiogroup" aria-label="Layout">
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = prefs.mode === m.id;
          return (
            <button
              key={m.id}
              role="radio"
              aria-checked={active}
              title={m.label}
              onClick={() => onChange({ mode: m.id })}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {!compact && <span className="hidden sm:inline">{m.label}</span>}
            </button>
          );
        })}
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground" title="Tile size">
        <span className="hidden sm:inline">Size</span>
        <input
          type="range"
          min={140}
          max={420}
          step={10}
          value={prefs.size}
          onChange={(e) => onChange({ size: Number(e.target.value) })}
          className="h-1 w-24 cursor-pointer accent-[hsl(var(--primary))]"
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground" title="Spacing">
        <span className="hidden sm:inline">Gap</span>
        <input
          type="range"
          min={0}
          max={24}
          step={2}
          value={prefs.gap}
          onChange={(e) => onChange({ gap: Number(e.target.value) })}
          className="h-1 w-16 cursor-pointer accent-[hsl(var(--primary))]"
        />
      </label>
    </div>
  );
}
