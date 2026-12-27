import type { Config } from "tailwindcss";

const token = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        background: token("--background"),
        surface: token("--surface"),
        "surface-2": token("--surface-2"),
        "surface-3": token("--surface-3"),
        subtle: token("--subtle"),
        border: token("--border"),
        "border-strong": token("--border-strong"),
        primary: { DEFAULT: token("--primary"), hover: token("--primary-hover"), muted: token("--primary-muted") },
        success: token("--success"),
        warning: token("--warning"),
        danger: token("--danger"),
        info: token("--info"),
        blue: token("--blue"),
        "on-accent": token("--on-accent"),
        muted: token("--muted"),
        faint: token("--faint"),
        foreground: token("--foreground"),
        "foreground-2": token("--foreground-2"),
      },
      borderRadius: {
        md: "0.3125rem",
        lg: "0.4375rem",
        xl: "0.625rem",
        "2xl": "0.75rem",
      },
      boxShadow: {
        card: "var(--shadow-card)",
        pop: "var(--shadow-pop)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "scale-in": { from: { opacity: "0", transform: "translateY(8px) scale(0.98)" }, to: { opacity: "1", transform: "translateY(0) scale(1)" } },
        "pulse-dot": { "0%, 100%": { opacity: "0.35" }, "50%": { opacity: "1" } },
      },
      animation: {
        "fade-in": "fade-in 200ms ease-out",
        "scale-in": "scale-in 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "pulse-dot": "pulse-dot 1.2s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
export default config;
