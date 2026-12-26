"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { updateKitchenTimeZoneAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";

const initialState: ActionState = { status: "idle", message: "" };

export function PinterestSyncTimeZoneSettings({ timeZone }: { timeZone: string }) {
  const [state, action, pending] = useSafeActionState(updateKitchenTimeZoneAction, initialState);
  const [selectedTimeZone, setSelectedTimeZone] = useState(timeZone);
  const router = useRouter();

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
      router.refresh();
    } else {
      toast.error(result.message);
    }
  });

  useEffect(() => {
    setSelectedTimeZone(
      timeZone === "UTC"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
        : timeZone,
    );
  }, [timeZone]);

  return (
    <div>
      <p className="font-semibold">Sync time zone</p>
      <p className="text-[0.9375rem] text-muted-foreground">
        The nightly sync starts shortly after midnight here.
      </p>
      <form onSubmit={submitWithoutReset(action)} className="mt-3 flex w-full max-w-md items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Pinterest sync time zone</span>
          <Select
            name="timeZone"
            value={selectedTimeZone}
            onChange={(event) => setSelectedTimeZone(event.target.value)}
          >
            {getTimeZones().map((zone) => (
              <option key={zone} value={zone}>{zone}</option>
            ))}
          </Select>
        </label>
        <Button type="submit" variant="secondary" className="h-12" disabled={pending} aria-label="Save time zone">Save</Button>
      </form>
    </div>
  );
}

function getTimeZones() {
  const supported = typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : [];

  return ["UTC", ...supported.filter((zone) => zone !== "UTC")];
}
