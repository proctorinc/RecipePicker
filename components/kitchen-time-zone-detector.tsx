"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { detectKitchenTimeZoneAction } from "@/lib/actions/operations";

/** Rendered only for owners whose kitchen still has the default time zone. */
export function KitchenTimeZoneDetector({ householdId }: { householdId: string }) {
  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone || timeZone === "UTC") return;

    // One attempt per browser, so an owner who really wants UTC can keep it.
    const key = `kitchen-time-zone-detected:${householdId}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, "1");
    } catch {
      return;
    }

    void detectKitchenTimeZoneAction(timeZone)
      .then(({ updated }) => {
        if (updated) {
          toast.success(`Kitchen time zone set to ${timeZone.replaceAll("_", " ")}. You can change it in Pinterest settings.`);
        }
      })
      .catch(() => undefined);
  }, [householdId]);

  return null;
}
