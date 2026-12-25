"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type Theme = "dark" | "light";

const STORAGE_KEY = "nexus-theme";

const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void; toggle: () => void } | null>(null);

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#0B0E16" : "#F5F6FB");
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("dark");

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    const initial: Theme = stored === "light" || stored === "dark" ? stored : "dark";
    setThemeState(initial);
    applyTheme(initial);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const toggle = useCallback(() => setTheme(theme === "dark" ? "light" : "dark"), [theme, setTheme]);
  const value = useMemo(() => ({ theme, setTheme, toggle }), [theme, setTheme, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}

export const CHART_SERIES = {
  primary: "#6C5CE7",
  warning: "#E3A018",
  danger: "#E05A5A",
  success: "#14A67F",
  blue: "#3B82F6",
};

const DARK_CHART = {
  grid: "#26304A",
  tick: "#8E98AC",
  label: "#E9EDF6",
  track: "#1A2030",
  cursor: { fill: "rgba(255,255,255,0.035)" },
  tooltip: {
    background: "#121723",
    border: "1px solid #263043",
    borderRadius: 12,
    fontSize: 12,
    color: "#E9EDF6",
    boxShadow: "0 16px 40px rgba(0,0,0,0.5)",
  },
};

const LIGHT_CHART = {
  grid: "#E3E8F1",
  tick: "#647084",
  label: "#141B2D",
  track: "#EDF0F7",
  cursor: { fill: "rgba(15,23,42,0.035)" },
  tooltip: {
    background: "#FFFFFF",
    border: "1px solid #DFE4EE",
    borderRadius: 12,
    fontSize: 12,
    color: "#141B2D",
    boxShadow: "0 16px 40px rgba(16,24,40,0.12)",
  },
};

export function useChartTheme() {
  const { theme } = useTheme();
  return theme === "dark" ? DARK_CHART : LIGHT_CHART;
}
