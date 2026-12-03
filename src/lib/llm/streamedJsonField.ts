/**
 * Reads one string field of a function call's JSON arguments while they stream, so its text can be shown as it is
 * written (the Career `reply` call, harper/tools/reply.ts). Each push returns the newly decoded text; an escape or a
 * surrogate pair cut by a chunk boundary waits for the next chunk.
 */
export function streamedJsonStringField(field: string) {
  const start = new RegExp(`"${field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*"`);
  let buffer = "";
  let at = -1;
  let done = false;
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "/": "/", "\\": "\\", '"': '"' };
  return (chunk: string) => {
    buffer += chunk;
    if (done) return "";
    if (at < 0) {
      const found = start.exec(buffer);
      if (!found) return "";
      at = found.index + found[0].length;
    }
    let out = "";
    while (at < buffer.length) {
      const char = buffer[at];
      if (char === '"') { done = true; break; }
      if (char !== "\\") { out += char; at += 1; continue; }
      const kind = buffer[at + 1];
      if (kind === undefined) break;
      if (kind !== "u") { out += escapes[kind] ?? kind; at += 2; continue; }
      if (at + 6 > buffer.length) break;
      const code = parseInt(buffer.slice(at + 2, at + 6), 16);
      if (code >= 0xd800 && code <= 0xdbff) {
        // A high surrogate goes out only with its pair.
        if (at + 12 > buffer.length) break;
        out += String.fromCharCode(code, parseInt(buffer.slice(at + 8, at + 12), 16));
        at += 12;
        continue;
      }
      out += String.fromCharCode(code);
      at += 6;
    }
    return out;
  };
}
