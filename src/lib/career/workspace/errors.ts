/** A refused or failed workspace call. The message is the model-facing fact. */
export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceError";
  }
}

export const notFound = (path: string) => new WorkspaceError(`${path} does not exist.`);

export const readOnly = (path: string, changedThrough?: string) =>
  new WorkspaceError(`${path} is read-only${changedThrough ? `; ${changedThrough}` : ""}.`);

export function errorText(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}
