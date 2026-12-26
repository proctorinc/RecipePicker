import { NextResponse } from "next/server";

import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import {
  logDebug,
  toErrorResponse,
  withRouteLogging,
} from "@/lib/server/logger";
import {
  planPinterestAutoSync,
  requestPinterestSync,
} from "@/lib/server/sync";

export const POST = withRouteLogging(
  "api.pinterest_sync_if_needed",
  async () => {
    const [household, appAccess] = await Promise.all([
      requireHouseholdContext(),
      getCurrentUserAccess(),
    ]);
    const plan = await planPinterestAutoSync({
      householdId: household.householdId,
      subscriptionTier: appAccess.subscriptionTier,
    });

    if (plan.status === "claimed") {
      const job = await requestPinterestSync({ householdId: household.householdId, trigger: "auto_new_pins", claimedAt: plan.startedAt });
      return NextResponse.json({ status: "triggered", syncRunId: job.syncRunId });
    }

    logDebug("pinterest.sync.skipped", {
      target: {
        householdId: household.householdId,
      },
      result: {
        status: plan.status,
      },
    });
    return NextResponse.json({ status: plan.status });
  },
  {
    onError: (error) => toErrorResponse(error, "Unable to evaluate Pinterest sync."),
  },
);
