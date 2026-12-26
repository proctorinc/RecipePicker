"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Moon, Sun, SunMoon } from "lucide-react";

import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  readThemePreference,
  resolveTheme,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/lib/theme";

const ThemeContext = createContext<{
  preference: ThemePreference;
  theme: "light" | "dark";
  setPreference: (preference: ThemePreference) => void;
}>({ preference: "system", theme: "light", setPreference() {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    function apply() {
      const next = readThemePreference(readStoredPreference());
      const resolved = resolveTheme(next, media.matches);
      document.documentElement.classList.toggle("dark", resolved === "dark");
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[resolved]);
      setPreferenceState(next);
      setTheme(resolved);
    }

    apply();
    media.addEventListener("change", apply);
    window.addEventListener("storage", apply);
    window.addEventListener("kitchen-theme-change", apply);
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("storage", apply);
      window.removeEventListener("kitchen-theme-change", apply);
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private browsing can refuse storage. The page then keeps following the system.
    }
    window.dispatchEvent(new Event("kitchen-theme-change"));
  }, []);

  const value = useMemo(() => ({ preference, theme, setPreference }), [preference, setPreference, theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeSwitch({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  // The stored choice is only known in the browser, so the first render must match the server's.
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);

  return (
    <SegmentedControl
      label="Appearance"
      className={className}
      value={isMounted ? preference : "system"}
      onChange={setPreference}
      options={[
        { value: "light", label: <><Icon icon={Sun} size="sm" />Light</> },
        { value: "dark", label: <><Icon icon={Moon} size="sm" />Dark</> },
        { value: "system", label: <><Icon icon={SunMoon} size="sm" />Auto</> },
      ]}
    />
  );
}

function readStoredPreference() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}
