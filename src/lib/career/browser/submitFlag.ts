/**
 * The model asks a browser run to submit with `submit: true`; the executor keeps its own two modes (prepare: nothing
 * outward, execute: the approved submission). `mode` is still read so earlier saved calls replay the same way.
 */
export function browserRunSubmits(input: Record<string, unknown>) {
  return input.submit === true || input.mode === "execute";
}

export function withBrowserMode(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const { submit, ...rest } = raw as Record<string, unknown>;
  return submit === undefined ? rest : { ...rest, mode: submit === true ? "execute" : "prepare" };
}
