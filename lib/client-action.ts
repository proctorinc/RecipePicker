import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

import type { ActionState } from "@/lib/actions/types";

export const ACTION_UNREACHABLE_MESSAGE =
  "We couldn't confirm that went through. Check your connection, then see whether it saved before trying again.";
export const ACTION_OUTDATED_MESSAGE =
  "The app was updated since you opened this page. Copy anything you want to keep, then refresh.";

/**
 * A server action that cannot be reached rejects in the browser, which replaces
 * the page with an error screen and loses what was typed. This turns that into
 * an ordinary error state. Redirects and Next's other signals still pass through.
 */
export function withActionFailureState<Args extends unknown[]>(action: (...args: Args) => Promise<ActionState>) {
  return async (...args: Args): Promise<ActionState> => {
    try {
      return await action(...args);
    } catch (error) {
      unstable_rethrow(error);
      return {
        status: "error",
        message: unstable_isUnrecognizedActionError(error) ? ACTION_OUTDATED_MESSAGE : ACTION_UNREACHABLE_MESSAGE,
      };
    }
  };
}
