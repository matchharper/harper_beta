import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { useJoinMailPrefill, type JoinMailPrefill } from "./useJoinMailPrefill";

test("/career/join reads what Ashley has once, after sign-in, and never over what they typed", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/career/join" });
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const calls: string[] = [];
  let payload: Partial<JoinMailPrefill> = { linkedinUrl: "https://www.linkedin.com/in/jane-doe", name: "Jane Doe" };
  let resume: { bytes: string; name: string } | null = null;
  const fetchWithAuth = async (url: string) => {
    calls.push(url);
    if (url.startsWith("/api/gtm/invite-resume")) {
      return resume
        ? new Response(resume.bytes, { status: 200, headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(resume.name) } })
        : new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  let resumeFile = null as File | null;
  let state = { name: "", linkedin: "" };
  let typeName: (value: string) => void = () => {};
  const Probe = ({ mailId, enabled }: { mailId: string; enabled: boolean }) => {
    const [name, setName] = useState("");
    const [linkedin, setLinkedin] = useState("");
    typeName = setName;
    state = { name, linkedin };
    useJoinMailPrefill({
      mailId,
      enabled,
      fetchWithAuth,
      onPrefill: (prefill) => {
        if (prefill.name) setName((current) => current || prefill.name || "");
        if (prefill.linkedinUrl) setLinkedin((current) => current || prefill.linkedinUrl || "");
      },
      onResume: (file) => {
        resumeFile = file;
      },
    });
    return null;
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const mail = "00000000-0000-4000-8000-000000000001";

  try {
    // Not signed in yet (email, code): nothing is read.
    await act(async () => root.render(<Probe mailId={mail} enabled={false} />));
    await flush();
    assert.deepEqual(calls, []);

    // Signed in at 이름: read once, both filled, and the attached résumé comes as a file.
    resume = { bytes: "%PDF-1.4 fixture", name: "Jane Doe CV.pdf" };
    await act(async () => root.render(<Probe mailId={mail} enabled />));
    await flush();
    await flush();
    assert.deepEqual(calls, [`/api/gtm/invite-prefill?m=${mail}`, `/api/gtm/invite-resume?m=${mail}`]);
    assert.deepEqual(state, { name: "Jane Doe", linkedin: "https://www.linkedin.com/in/jane-doe" });
    assert.equal((resumeFile as File | null)?.name, "Jane Doe CV.pdf");
    assert.equal(await (resumeFile as File | null)?.text(), "%PDF-1.4 fixture");

    // On to 자료: not read again.
    await act(async () => root.render(<Probe mailId={mail} enabled />));
    await flush();
    assert.equal(calls.length, 2);

    // Not a Harper mail: nothing is read.
    await act(async () => root.unmount());
    const second = createRoot(dom.window.document.getElementById("root")!);
    calls.length = 0;
    await act(async () => second.render(<Probe mailId="" enabled />));
    await flush();
    assert.deepEqual(calls, []);

    // What they already typed stays; no résumé in the mail, nothing comes.
    resume = null;
    resumeFile = null;
    payload = { linkedinUrl: null, name: "Jane Doe" };
    await act(async () => second.render(<Probe mailId={mail} enabled={false} />));
    await act(async () => typeName("제인"));
    await act(async () => second.render(<Probe mailId={mail} enabled />));
    await flush();
    assert.deepEqual(state, { name: "제인", linkedin: "" });
    assert.equal(resumeFile, null);
    await act(async () => second.unmount());
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
