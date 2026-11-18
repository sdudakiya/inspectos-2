import React, { createContext, useContext, useEffect, useState } from "react";

export type ThemeId =
  | "precision-dark"
  | "daylight-clean"
  | "midnight-navy"
  | "cyber-matrix"
  | "stealth-titanium";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  tagline: string;
  mode: "dark" | "light";
  primaryColor: string;
  bgColor: string;
  accentColor: string;
}

export const THEMES: ThemeOption[] = [
  {
    id: "precision-dark",
    name: "Precision Dark",
    tagline: "Industrial obsidian graphite with signal amber and teal",
    mode: "dark",
    primaryColor: "oklch(0.82 0.165 75)",
    bgColor: "oklch(0.145 0.007 265)",
    accentColor: "oklch(0.72 0.12 195)",
  },
  {
    id: "daylight-clean",
    name: "Daylight Workshop",
    tagline: "High-contrast clean light theme for bright shops & sunlight",
    mode: "light",
    primaryColor: "oklch(0.68 0.18 50)",
    bgColor: "oklch(0.985 0.003 260)",
    accentColor: "oklch(0.58 0.14 200)",
  },
  {
    id: "midnight-navy",
    name: "Midnight Ocean",
    tagline: "Deep nautical slate blue with electric ice-cyan highlights",
    mode: "dark",
    primaryColor: "oklch(0.78 0.14 210)",
    bgColor: "oklch(0.135 0.02 245)",
    accentColor: "oklch(0.74 0.16 45)",
  },
  {
    id: "cyber-matrix",
    name: "Neon Night",
    tagline: "Pitch black high contrast with electric volt lime & violet",
    mode: "dark",
    primaryColor: "oklch(0.84 0.22 135)",
    bgColor: "oklch(0.105 0.006 280)",
    accentColor: "oklch(0.72 0.22 320)",
  },
  {
    id: "stealth-titanium",
    name: "Stealth Titanium",
    tagline: "Matte gunmetal and platinum with minimalist signal accents",
    mode: "dark",
    primaryColor: "oklch(0.92 0.01 260)",
    bgColor: "oklch(0.155 0.004 260)",
    accentColor: "oklch(0.65 0.22 15)",
  },
];

const THEME_STORAGE_KEY = "claritauto-theme";

interface ThemeContextType {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  currentThemeConfig: ThemeOption;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    if (typeof window === "undefined") return "precision-dark";
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    return saved && THEMES.some((t) => t.id === saved) ? saved : "precision-dark";
  });

  const setTheme = (newTheme: ThemeId) => {
    setThemeState(newTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    } catch {
      // storage unavailable
    }
  };

  useEffect(() => {
    const active = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;
    const root = document.documentElement;

    root.setAttribute("data-theme", theme);
    if (active.mode === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
      root.style.colorScheme = "light";
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
      root.style.colorScheme = "dark";
    }
  }, [theme]);

  const currentThemeConfig = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;

  return (
    <ThemeContext.Provider value={{ theme, setTheme, currentThemeConfig }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
