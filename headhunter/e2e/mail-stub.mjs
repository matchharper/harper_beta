// Stands in for Resend on loopback: records each send, answers like Resend. Nothing leaves the machine.
import http from "node:http";
import { appendFileSync } from "node:fs";
let n = 0;
const out = process.argv[2];
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const id = `stub-${++n}`;
    if (req.method === "POST") appendFileSync(out, JSON.stringify({ id, path: req.url, idem: req.headers["idempotency-key"] ?? null, body: JSON.parse(body || "{}") }) + "\n");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.method === "GET" ? { id: req.url.split("/").pop(), message_id: `<${req.url.split("/").pop()}@stub.local>` } : { id }));
  });
}).listen(55025, "127.0.0.1", () => console.log("mail stub on 55025"));
