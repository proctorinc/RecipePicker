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
          toast: "!rounded-tile !border-0 !bg-primary !font-sans !text-primary-foreground !shadow-control",
          description: "!text-primary-foreground/80",
          actionButton: "!rounded-full !bg-primary-foreground !text-primary",
          cancelButton: "!rounded-full !bg-primary-foreground/15 !text-primary-foreground",
        },
      }}
    />
  );
}
