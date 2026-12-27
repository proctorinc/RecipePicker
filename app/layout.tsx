import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Parkinsans } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";

import { Providers } from "@/components/providers";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { THEME_COLORS, THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

const parkinsans = Parkinsans({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Recipe Picker",
  applicationName: "Recipe Picker",
  description: "Save recipes from any website, keep them in one place, and pick what to cook next.",
  appleWebApp: { title: "Recipes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: THEME_COLORS.light,
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    // The theme script adds the `dark` class before React takes over.
    <html lang="en" className={parkinsans.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <ClerkProvider appearance={clerkAppearance}>
          <Providers>{children}</Providers>
        </ClerkProvider>
      </body>
    </html>
  );
}
