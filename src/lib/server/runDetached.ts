import { after } from "next/server";

/**
 * Starts work the caller does not wait for. Inside a request, after() keeps the
 * serverless invocation alive until it settles; a script's own process does.
 * Only for work whose failure leaves nothing wrong behind, such as a shared
 * cache a later read fills again.
 */
export function runDetached(label: string, task: () => Promise<unknown>) {
  const running = Promise.resolve()
    .then(task)
    .catch((error) =>
      console.warn(`[detached] ${label} failed`, error instanceof Error ? error.message : String(error))
    );
  try {
    after(running);
  } catch {
    // Outside a request scope (scripts, tests) there is nothing to extend.
  }
}
