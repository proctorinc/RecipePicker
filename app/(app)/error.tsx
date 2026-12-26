"use client";

import { ErrorScreen } from "@/components/error-screen";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorScreen embedded onRetry={reset} />;
}
