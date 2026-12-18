import React, { useEffect, useState } from "react";
import { ThemeContext, THEMES, type ThemeId } from "./theme-context";
const THEME_STORAGE_KEY = "claritauto-theme";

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
