"use client";

import { startTransition, useEffect, useRef, type FormEvent } from "react";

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

/**
 * React resets a `<form action>` when its action finishes, even after a failure,
 * which puts selects and checkboxes back to their defaults. Use this as
 * `onSubmit` for forms that must keep what was entered.
 */
export function submitWithoutReset(formAction: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
}
