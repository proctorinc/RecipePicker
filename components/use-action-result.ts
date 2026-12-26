"use client";

import { useEffect, useRef } from "react";

/**
 * Runs `handler` exactly once for each new, non-idle action state object.
 * The handler may close over changing props or drafts without re-running.
 */
export function useActionResult<State extends { status: string }>(
  state: State,
  handler: (state: State) => void,
) {
  const handlerRef = useRef(handler);
  const handledRef = useRef<State>(state);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (handledRef.current === state) return;
    handledRef.current = state;
    if (state.status !== "idle") handlerRef.current(state);
  }, [state]);
}
