import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      // Three shapes only: tiles (16px), panels and photos (28px), and full circles or pills.
      borderRadius: {
        xl: "1rem",
        "2xl": "1rem",
        "3xl": "1.75rem",
        tile: "1rem",
        panel: "1.75rem",
        hero: "2.25rem",
      },
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: "hsl(var(--card))",
        "card-foreground": "hsl(var(--card-foreground))",
        popover: "hsl(var(--popover))",
        "popover-foreground": "hsl(var(--popover-foreground))",
        primary: "hsl(var(--primary))",
        "primary-foreground": "hsl(var(--primary-foreground))",
        secondary: "hsl(var(--secondary))",
        "secondary-foreground": "hsl(var(--secondary-foreground))",
        muted: "hsl(var(--muted))",
        "muted-foreground": "hsl(var(--muted-foreground))",
        accent: "hsl(var(--accent))",
        "accent-foreground": "hsl(var(--accent-foreground))",
        destructive: "hsl(var(--destructive))",
        "destructive-foreground": "hsl(var(--destructive-foreground))",
        success: "hsl(var(--success))",
        warning: "hsl(var(--warning))",
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        gold: "hsl(var(--gold))",
        "gold-foreground": "hsl(var(--gold-foreground))",
      },
      boxShadow: {
        control: "var(--shadow-control)",
      },
      transitionTimingFunction: {
        kitchen: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      keyframes: {
        rise: { from: { opacity: "0", transform: "translateY(14px)" } },
        fade: { from: { opacity: "0" } },
        "fade-out": { to: { opacity: "0" } },
        pop: { "0%": { transform: "scale(0.6)" }, "60%": { transform: "scale(1.12)" }, "100%": { transform: "scale(1)" } },
        "sheet-in": { from: { transform: "translateY(100%)" } },
        "sheet-out": { to: { transform: "translateY(100%)" } },
        "dialog-in": { from: { opacity: "0", transform: "translateY(12px) scale(0.97)" } },
        "dialog-out": { to: { opacity: "0", transform: "scale(0.98)" } },
        "menu-in": { from: { opacity: "0", transform: "translateY(-8px) scale(0.98)" } },
      },
      animation: {
        rise: "rise 480ms cubic-bezier(0.22, 1, 0.36, 1) backwards",
        fade: "fade 320ms ease-out backwards",
        "fade-out": "fade-out 180ms ease-in forwards",
        pop: "pop 320ms cubic-bezier(0.22, 1, 0.36, 1)",
        "sheet-in": "sheet-in 420ms cubic-bezier(0.22, 1, 0.36, 1)",
        "sheet-out": "sheet-out 220ms ease-in forwards",
        "dialog-in": "dialog-in 320ms cubic-bezier(0.22, 1, 0.36, 1)",
        "dialog-out": "dialog-out 160ms ease-in forwards",
        "menu-in": "menu-in 240ms cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [
    plugin(({ addVariant }) => {
      // The header is still over a full-bleed photo marked with `data-immersive`.
      addVariant("immersive", ":root:has([data-immersive]):not([data-scrolled]) &");
      // The page has moved far enough for the header to need its own background.
      addVariant("scrolled", ":root[data-scrolled] &");
      // The recipe page brings its own photo controls on phones.
      addVariant("on-recipe", ":root:has([data-recipe-hero]) &");
    }),
  ],
};

export default config;
