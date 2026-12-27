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
  if (meta) meta.setAttribute("content", theme === "dark" ? "#0F1013" : "#F6F6F3");
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    const initial: Theme = stored === "dark" ? "dark" : "light";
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
  primary: "#3D5AD4",
  warning: "#A86405",
  danger: "#B9382C",
  success: "#1C7C58",
  blue: "#2C6BCB",
};

const DARK_CHART = {
  grid: "#2A2D34",
  tick: "#8C929B",
  label: "#E9EBEE",
  track: "#1F2126",
  cursor: { fill: "rgba(255,255,255,0.035)" },
  tooltip: {
    background: "#17191D",
    border: "1px solid #2A2D34",
    borderRadius: 8,
    fontSize: 12,
    color: "#E9EBEE",
    boxShadow: "0 10px 28px rgba(0,0,0,0.5)",
  },
};

const LIGHT_CHART = {
  grid: "#E3E3DE",
  tick: "#6C7178",
  label: "#17191C",
  track: "#E8E8E3",
  cursor: { fill: "rgba(20,24,31,0.035)" },
  tooltip: {
    background: "#FFFFFF",
    border: "1px solid #E3E3DE",
    borderRadius: 8,
    fontSize: 12,
    color: "#17191C",
    boxShadow: "0 8px 24px rgba(20,24,31,0.08)",
  },
};

export function useChartTheme() {
  const { theme } = useTheme();
  return theme === "dark" ? DARK_CHART : LIGHT_CHART;
}
