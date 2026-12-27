"use client";

import { Suspense, type ReactNode } from "react";
import { Toaster } from "sonner";

import { AppRouteTransitionProvider } from "@/components/app-route-transition";
import { ThemeProvider, useTheme } from "@/components/theme";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <Suspense fallback={<ProviderFallback>{children}</ProviderFallback>}>
        <AppRouteTransitionProvider>
          {children}
          <AppToaster />
        </AppRouteTransitionProvider>
      </Suspense>
    </ThemeProvider>
  );
}

function ProviderFallback({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <AppToaster />
    </>
  );
}

function AppToaster() {
  const { theme } = useTheme();

  return (
    <Toaster
      theme={theme}
      position="top-center"
      toastOptions={{
        classNames: {
          toast: "!rounded-tile !border-0 !bg-foreground !font-sans !text-background !shadow-control",
          description: "!text-background/80",
          actionButton: "!rounded-full !bg-background !text-foreground",
          cancelButton: "!rounded-full !bg-background/15 !text-background",
        },
      }}
    />
  );
}
