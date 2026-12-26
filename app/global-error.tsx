"use client";

import { useEffect } from "react";

import { ErrorScreen } from "@/components/error-screen";
import { readThemePreference, resolveTheme, THEME_STORAGE_KEY } from "@/lib/theme";
import "./globals.css";

/** Replaces the root layout, so it sets up the theme and a font by itself. */
export default function GlobalError() {
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      // Without storage the page follows the system theme.
    }
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.classList.toggle("dark", resolveTheme(readThemePreference(stored), prefersDark) === "dark");
  }, []);

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased" style={{ fontFamily: "Parkinsans, system-ui, sans-serif" }}>
        <title>Recipe Picker</title>
        <ErrorScreen />
      </body>
    </html>
  );
}
