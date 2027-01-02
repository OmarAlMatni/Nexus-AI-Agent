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
  if (meta) meta.setAttribute("content", theme === "dark" ? "#090B10" : "#F6F7F9");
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

const DARK_CHART = {
  grid: "#222A38",
  tick: "#94A0B0",
  label: "#E8ECF3",
  track: "#181E29",
  cursor: { fill: "rgba(255,255,255,0.04)" },
  series: {
    primary: "#7C92FF",
    warning: "#E9AB50",
    danger: "#EE7476",
    success: "#48C294",
    blue: "#78A6F8",
  },
  tooltip: {
    background: "#11151D",
    border: "1px solid #232B3A",
    borderRadius: 8,
    fontSize: 12,
    color: "#E8ECF3",
    boxShadow: "0 16px 40px rgba(0,0,0,0.6)",
  },
};

const LIGHT_CHART = {
  grid: "#E4E8EE",
  tick: "#5C6572",
  label: "#11151C",
  track: "#EEF1F5",
  cursor: { fill: "rgba(15,23,42,0.035)" },
  series: {
    primary: "#3752CD",
    warning: "#A6630A",
    danger: "#BE342C",
    success: "#187A58",
    blue: "#2766C7",
  },
  tooltip: {
    background: "#FFFFFF",
    border: "1px solid #E1E5EB",
    borderRadius: 8,
    fontSize: 12,
    color: "#11151C",
    boxShadow: "0 12px 30px rgba(15,23,42,0.1)",
  },
};

export function useChartTheme() {
  const { theme } = useTheme();
  return theme === "dark" ? DARK_CHART : LIGHT_CHART;
}
