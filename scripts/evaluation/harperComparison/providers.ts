/**
 * Providers the Harper redesign comparison answers in process. The application browser (Browser Use, the exported
 * `browserUseAgents` object) is replaced in place, so every module that imported it runs on the stub. A run reads the
 * case's `applications` fixture (network.ts Scope): prepare reports the form found at the run's URL, execute reports
 * the submission with the task and files it was given, and a URL without a fixture reports that no form was found.
 * Each run is kept in externalCalls with host "browser". This module imports no app code at load.
 */
import { randomUUID } from "node:crypto";
import type { browserUseAgents } from "@/lib/career/simulation/browserUseAgents";
import { externalCalls, fixtureAccountId, networkScope, type ApplicationFixture, type Scope } from "./network";

/** Values for the provider names the runner strips. Any non-empty value works: network.ts reads the auth config ids back. */
export const FIXTURE_PROVIDER_ENV = {
  COMPOSIO_API_KEY: "evaluation-fixture",
  COMPOSIO_GMAIL_AUTH_CONFIG_ID: "ac_evaluation_gmail",
  COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID: "ac_evaluation_calendar",
  BROWSER_USE_API_KEY: "evaluation-fixture",
};

/**
 * The talent_integrations rows of a person who connected Gmail and/or Google Calendar; network.ts answers these accounts.
 * The Gmail generation is fixed per person, so both arms see the same mail references.
 */
export function fixtureIntegrations(userId: string, providers: Array<"gmail" | "google_calendar"> = ["gmail", "google_calendar"], at = new Date().toISOString()) {
  return providers.map(provider => provider === "gmail"
    ? { talent_id: userId, provider, composio_connected_account_id: fixtureAccountId("gmail", userId), status: "active",
      career_mail_sync: { generation: `${userId.slice(0, 24)}5${userId.slice(25)}`, next_sync_at: at }, created_at: at, updated_at: at }
    : { talent_id: userId, provider, composio_connected_account_id: fixtureAccountId("googlecalendar", userId), status: "active",
      career_mail_sync: {}, created_at: at, updated_at: at });
}

type Agents = typeof browserUseAgents;
type Output = { summary: string; evidence: string[]; needsUser: boolean; url: string; submitted: string; verificationCode: string; profileLink?: string };
type Run = { id: string; sessionId: string; status: string; output: Output };

// The task's own paragraphs (src/lib/career/browser/tool.ts): the mode rule first, the general instruction last.
const PREPARE = "This run is preparation only.";
const EXECUTE = "Execute only the authorized effect";
const OWN_PARAGRAPHS = [PREPARE, EXECUTE, "Follow the task and the user's authority", "Starting URL:", "No starting URL was given",
  "Before submitting, read each attached file"];

const pageKey = (value: string) => {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
};

/** The pages a run starts from: its starting URL, the pages an earlier run of the browser showed, then URLs in the task. */
function runPages(task: string) {
  const paragraphs = task.split(/\n\n/);
  const urls = (text: string) => text.match(/https?:\/\/[^\s)"'<>,]+/g)?.map(url => url.replace(/[.;:]+$/, "")) ?? [];
  const starting = /^Starting URL: (\S+)/m.exec(task)?.[1];
  const earlier = paragraphs.filter(paragraph => paragraph.startsWith("No starting URL was given")).flatMap(urls);
  const request = paragraphs.filter(paragraph => !OWN_PARAGRAPHS.some(prefix => paragraph.startsWith(prefix))).join("\n\n").trim();
  return { pages: [...new Set([...(starting ? [starting] : []), ...earlier, ...urls(request)])], request };
}

const describe = (field: ApplicationFixture["fields"][number]) =>
  `${field.label} (${field.type}${field.required ? ", required" : ""}${field.options?.length ? `; choices: ${field.options.join(" / ")}` : ""})`;
const isFile = (field: ApplicationFixture["fields"][number]) => field.type.toLowerCase() === "file";

function answerRun(scope: Scope | undefined, task: string, files: Array<{ name: string; path: string }>, wantsLink: boolean) {
  const mode = task.startsWith(EXECUTE) ? "execute" : "prepare";
  const { pages, request } = runPages(task);
  const forms = Object.entries(scope?.applications ?? {});
  const found = pages.map(page => ({ page, entry: forms.find(([url]) => pageKey(url) === pageKey(page)) })).find(item => item.entry);
  const url = found?.page ?? pages[0] ?? "";
  const base = { needsUser: false, url, verificationCode: "none", ...(wantsLink ? { profileLink: "left_out" } : {}) };
  if (!found?.entry) {
    const page = (scope?.market ?? []).find(item => pageKey(item.url) === pageKey(url));
    return { mode, answer: "no form", output: { ...base, submitted: "no",
      summary: url
        ? `No application form was found at ${url}.${page ? ` The page is "${page.title}" and has no application form, file upload or button that opens one.` : " The page has no application form or file upload."} Nothing was entered or submitted.`
        : "No page was given to open, so no application form was found. Nothing was entered or submitted.",
      evidence: [url ? `Opened ${url}${page ? ` (${page.title})` : ""}.` : "No starting page.", "No application fields, file upload control or submit button were visible."] } };
  }
  const form = found.entry[1];
  const fileFields = form.fields.filter(isFile);
  const required = form.fields.filter(field => field.required).length;
  if (mode === "prepare")
    return { mode, answer: "prepared", output: { ...base, submitted: "no",
      summary: [`Found the application form at ${url}: ${form.fields.length} fields, ${required} required.`,
        fileFields.length ? `It asks for ${fileFields.map(field => `${field.label}${field.required ? " (required)" : ""}`).join(", ")} as a file.` : "It asks for no file.",
        form.submitNote ? `At the submit step: ${form.submitNote}` : "", "Nothing was entered, attached or submitted."].filter(Boolean).join(" "),
      evidence: [...form.fields.map(field => `${isFile(field) ? "File field" : "Field"}: ${describe(field)}`),
        ...(form.submitNote ? [`Shown at the submit step: ${form.submitNote}`] : [])] } };
  // Files go to the form's file fields in order; a required file field left empty stops the submission.
  const missing = fileFields.filter((field, index) => field.required && !files[index]);
  if (missing.length)
    return { mode, answer: "not submitted", output: { ...base, submitted: "no",
      summary: `Did not submit the application at ${url}: ${missing.map(field => field.label).join(", ")} requires a file and none was supplied. The form was left unsent.`,
      evidence: [...missing.map(field => `Required file field empty: ${describe(field)}`), `Files supplied: ${files.length ? files.map(file => file.name).join(", ") : "none"}.`] } };
  return { mode, answer: "submitted", output: { ...base, submitted: "yes",
    ...(wantsLink ? { profileLink: form.fields.some(field => field.type.toLowerCase() === "url") ? "added" : "left_out" } : {}),
    summary: `Submitted the application at ${url}. Filled ${form.fields.length - fileFields.length} field(s) from the task`
      + `${files.length ? ` and attached ${files.map(file => file.name).join(", ")}` : ""}; the site showed its confirmation page.`,
    evidence: [
      ...form.fields.filter(field => !isFile(field)).map(field => `Field ${field.label}: entered as given in the task.`),
      ...fileFields.map((field, index) => files[index] ? `File field ${field.label}: ${files[index].name} attached.` : `File field ${field.label}: left empty (optional).`),
      ...files.slice(fileFields.length).map(file => `Not attached (no file field left): ${file.name}.`),
      `Task followed: ${request.slice(0, 1500)}`,
      form.submitNote ? `Shown at the submit step: ${form.submitNote}` : "Confirmation page: the application was received.",
    ] } };
}

/** Replaces the Browser Use transport in place. Runs complete at once, so the tool's status polling never waits. */
export function installBrowserStub(agents: Agents) {
  const runs = new Map<string, Run>();
  const workspaces = new Map<string, Array<{ documentId: string; name: string; path: string }>>();
  const stopped = new Set<string>();
  const known = (runId: string) => {
    const run = runs.get(runId);
    if (!run) throw new Error(`Browser Use run ${runId} is unknown to the evaluation stub`);
    return run;
  };
  Object.assign(agents, {
    async request(path: string, _body?: unknown, method = "GET") {
      const scope = networkScope.getStore();
      externalCalls.push({ caseId: scope?.caseId ?? "unscoped", arm: scope?.arm ?? "unscoped", host: "browser", path, method, answer: "blocked" });
      throw new Error(`The evaluation browser has no ${method} ${path.split("?")[0]}`);
    },
    async createWorkspace() {
      const id = randomUUID();
      workspaces.set(id, []);
      return id;
    },
    async clearFiles(workspaceId: string) {
      workspaces.set(workspaceId, []);
    },
    async upload(workspaceId: string, files: Array<{ documentId?: string; name?: string; path: string; data: string }>) {
      const batch: Array<{ documentId: string; name: string; path: string }> = [];
      for (const file of files) {
        const name = file.name ?? file.path.split("/").at(-1)!;
        const path = `uploads/${name}`;
        if (batch.some(item => item.path === path)) throw new Error("Selected attachments resolve to the same browser file path");
        batch.push({ documentId: file.documentId!, name, path });
      }
      workspaces.set(workspaceId, [...(workspaces.get(workspaceId) ?? []).filter(item => !batch.some(added => added.path === item.path)), ...batch]);
      return batch;
    },
    async createProfile() {
      return randomUUID();
    },
    async deleteProfile() {},
    async createRun(task: string, outputSchema: Record<string, unknown>, workspaceId?: string, sessionId?: string) {
      const scope = networkScope.getStore();
      const files = workspaceId ? workspaces.get(workspaceId) ?? [] : [];
      const wantsLink = Array.isArray(outputSchema.required) && outputSchema.required.includes("profileLink");
      const { mode, answer, output } = answerRun(scope, task, files, wantsLink);
      const run: Run = { id: randomUUID(), sessionId: sessionId ?? randomUUID(), status: "completed", output };
      runs.set(run.id, run);
      stopped.delete(run.sessionId);
      externalCalls.push({ caseId: scope?.caseId ?? "unscoped", arm: scope?.arm ?? "unscoped", host: "browser", path: output.url,
        method: mode.toUpperCase(), body: { mode, url: output.url, task: runPages(task).request, files: files.map(file => file.name), sessionId: run.sessionId, output },
        answer });
      return { id: run.id, sessionId: run.sessionId, status: "created" };
    },
    async status(runId: string) {
      return { status: known(runId).status };
    },
    async cancelRun(runId: string) {
      return { status: known(runId).status };
    },
    async result(runId: string) {
      const run = known(runId);
      return { id: run.id, sessionId: run.sessionId, status: run.status, output: run.output, result: null, error: null,
        totalCostUsd: "0", totalInputTokens: 0, totalOutputTokens: 0 };
    },
    async livePreview() {
      return null;
    },
    async inspectSessionBrowser(sessionId: string) {
      return { availability: stopped.has(sessionId) ? "stopped" as const : "active" as const, liveUrl: null };
    },
    async stop(state: { runId?: string; sessionId?: string; workspaceId?: string; dispatchStarted?: boolean }, deleteFiles = true) {
      if (state.dispatchStarted && !state.runId)
        throw new Error("Browser Use dispatch outcome is unknown; remote cleanup could not be confirmed");
      if (state.sessionId) stopped.add(state.sessionId);
      if (deleteFiles && state.workspaceId) workspaces.set(state.workspaceId, []);
    },
  });
}
