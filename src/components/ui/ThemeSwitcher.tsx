import { useState } from "react";
import { Check, Moon, Palette, Sun } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { THEMES, ThemeId, useTheme } from "@/lib/theme-context";
import { cn } from "@/lib/utils";

export function ThemeSwitcher({
  trigger,
  className,
}: {
  trigger?: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { theme, setTheme } = useTheme();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            aria-label="Change workshop theme"
            className={cn(
              "flex h-9 items-center justify-center gap-2 rounded-xl border border-border/50 bg-card/60 px-3 text-xs font-semibold text-muted-foreground transition-all hover:bg-card hover:text-foreground active:scale-95",
              className,
            )}
          >
            <Palette className="h-4 w-4" />
            <span className="hidden sm:inline">Theme</span>
          </button>
        )}
      </DialogTrigger>

      <DialogContent className="max-w-md glass-raised border-border/80 p-5 space-y-4">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/15 text-primary">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle className="font-display text-lg font-bold text-foreground">
                Workshop Appearance
              </DialogTitle>
              <p className="text-xs text-muted-foreground">
                Select your preferred theme and visual environment
              </p>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-2.5 pt-1">
          {THEMES.map((t) => {
            const isSelected = t.id === theme;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTheme(t.id);
                  setOpen(false);
                }}
                className={cn(
                  "group flex w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition-all active:scale-[0.99]",
                  isSelected
                    ? "border-primary bg-primary/10 shadow-glow-primary/20 ring-1 ring-primary/40"
                    : "border-border/40 bg-card/50 hover:border-border/80 hover:bg-card/80",
                )}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold text-foreground">{t.name}</span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t.mode === "light" ? (
                        <>
                          <Sun className="h-2.5 w-2.5" /> Light
                        </>
                      ) : (
                        <>
                          <Moon className="h-2.5 w-2.5" /> Dark
                        </>
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed truncate">
                    {t.tagline}
                  </p>
                </div>

                {/* Color swatches preview */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex -space-x-1.5 overflow-hidden p-0.5 rounded-full border border-border/50 bg-background/50">
                    <span
                      className="inline-block h-4 w-4 rounded-full shadow-xs"
                      style={{ backgroundColor: t.primaryColor }}
                      title="Primary"
                    />
                    <span
                      className="inline-block h-4 w-4 rounded-full shadow-xs"
                      style={{ backgroundColor: t.accentColor }}
                      title="Accent"
                    />
                    <span
                      className="inline-block h-4 w-4 rounded-full border border-border/50 shadow-xs"
                      style={{ backgroundColor: t.bgColor }}
                      title="Background"
                    />
                  </div>

                  <div
                    className={cn(
                      "grid h-6 w-6 place-items-center rounded-full transition-colors",
                      isSelected ? "bg-primary text-primary-foreground" : "text-transparent",
                    )}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
