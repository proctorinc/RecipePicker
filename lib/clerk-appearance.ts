const panelRadius = "1.75rem";
const pill = { borderRadius: "9999px", boxShadow: "none" };

/**
 * Clerk's own screens follow the app's theme through the same CSS variables.
 * Clerk draws borders at low opacity, so they start from the text colour instead of `--border`.
 */
export const clerkAppearance = {
  variables: {
    colorBackground: "hsl(var(--card))",
    colorForeground: "hsl(var(--foreground))",
    colorPrimary: "hsl(var(--primary))",
    colorPrimaryForeground: "hsl(var(--primary-foreground))",
    colorMuted: "hsl(var(--secondary))",
    colorMutedForeground: "hsl(var(--muted-foreground))",
    colorNeutral: "hsl(var(--foreground))",
    colorInput: "hsl(var(--background))",
    colorInputForeground: "hsl(var(--foreground))",
    colorBorder: "hsl(var(--foreground))",
    colorRing: "hsl(var(--ring))",
    colorDanger: "hsl(var(--destructive))",
    colorSuccess: "hsl(var(--success))",
    colorWarning: "hsl(var(--warning))",
    colorModalBackdrop: "rgb(23 16 12)",
    fontFamily: "var(--font-sans), system-ui, sans-serif",
    fontSize: "0.9375rem",
    borderRadius: "1rem",
  },
  elements: {
    cardBox: { borderRadius: panelRadius, boxShadow: "none" },
    card: { boxShadow: "none" },
    userButtonPopoverCard: { borderRadius: panelRadius },
    formButtonPrimary: { ...pill, minHeight: "2.75rem" },
    socialButtonsBlockButton: { ...pill, minHeight: "2.75rem" },
    formFieldInput: { minHeight: "2.75rem", fontSize: "1rem" },
  },
};
