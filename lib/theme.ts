export const THEME_STORAGE_KEY = "kitchen-theme";
export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const THEME_COLORS = { light: "#f8f1e8", dark: "#17100c" } as const;

export function readThemePreference(value: string | null | undefined): ThemePreference {
  return THEME_PREFERENCES.find((preference) => preference === value) ?? "system";
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean) {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

/** Runs before the first paint so the page never flashes the wrong theme. */
export const THEME_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");var d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;
