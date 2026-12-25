"use client";

import { Toaster } from "sonner";
import { AuthProvider } from "@/lib/auth";
import { ThemeProvider, useTheme } from "@/lib/theme";

function ThemedToaster() {
  const { theme } = useTheme();
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      toastOptions={{
        style: {
          background: "rgb(var(--surface))",
          border: "1px solid rgb(var(--border))",
          color: "rgb(var(--foreground))",
          borderRadius: "12px",
          boxShadow: "var(--shadow-pop)",
        },
      }}
    />
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>{children}</AuthProvider>
      <ThemedToaster />
    </ThemeProvider>
  );
}
