import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentDocumentRow } from "@/lib/talentOnboarding/models";
import { readCompanyResumeFiles } from "./company";
import type { RoleMaterial } from "./store";

const document = (id: string, patch: Partial<TalentDocumentRow> = {}) => ({
  id, talent_id: "owner", kind: "resume", is_primary: false, is_public: true,
  is_deleted: false, file_name: `${id}.pdf`, storage_path: id, revision: 1, ...patch,
} as TalentDocumentRow);
const material = (documents: TalentDocumentRow[], source: Record<string, unknown> = {}) => ({
  id: "accepted", talent_id: "owner", role_id: "role", action: "set", documents, source,
} as RoleMaterial);
function fixture(documents: TalentDocumentRow[], paths = documents.map(d => d.storage_path!), cached: Array<{document_id: string; storage_path: string}> = []) {
  const exists = new Set(paths);
  const reads: string[] = [];
  const rows: Record<string, unknown[]> = { talent_documents: documents, talent_role_material_files: cached,
    talent_users: [{ user_id: "owner", deleted_at: null, resume_storage_path: "legacy", resume_file_name: "legacy.pdf", resume_links: [] }],
    talent_opportunity_recommendation: [] };
  const admin = {
    from(table: string) {
      let selected = rows[table] ?? [];
      const query = {
        select: () => query,
        eq(key: string, value: unknown) { selected = selected.filter(row => !(key in (row as object)) || (row as Record<string, unknown>)[key] === value); return query; },
        is: () => query, not: () => query, limit: () => query,
        insert: async () => ({ error: null }),
        returns: async () => ({ data: selected, error: null }),
        maybeSingle: async () => ({ data: selected[0] ?? null, error: null }),
        then(resolve: (result: unknown) => unknown) { return Promise.resolve({ data: selected, error: null }).then(resolve); },
      };
      return query;
    },
    storage: { from: () => ({ exists: async (path: string) => { reads.push(path); return { data: exists.has(path), error: null }; },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://files.test/${path}` }, error: null }) }) },
  } as unknown as TalentAdminClient;
  return { admin, reads, read: (shared: RoleMaterial | null) => readCompanyResumeFiles({ admin, userId: "owner", material: shared }) };
}

test("old automatic snapshots cannot expose other uploads, even if their files still exist", async () => {
  const old = document("old", { is_primary: true });
  const current = document("current", { is_primary: true });
  const f = fixture([document("old", { is_deleted: true }), document("other"), current]);
  const result = await f.read(material([old, document("other")], { defaultAcceptance: true, agentSnapshot: true }));
  assert.deepEqual(result.documents.map(d => d.id), ["current"]);
  assert.equal(result.materialId, null);
  assert.deepEqual(f.reads, ["current"]);
});

test("an explicit private role resume wins over the current primary and keeps its approved version", async () => {
  const selected = document("selected", { is_public: false, revision: 3 });
  const f = fixture([document("current", { is_primary: true }), document("selected", { revision: 4, is_deleted: true })]);
  const result = await f.read(material([selected]));
  assert.deepEqual(result.documents, [selected]);
  assert.equal(result.primaryResume?.revision, 3);
  assert.equal(result.materialId, "accepted");
});

test("missing selected source hides the button without substituting an unselected primary", async () => {
  const f = fixture([document("current", { is_primary: true })]);
  const result = await f.read(material([document("gone")]));
  assert.deepEqual(result.documents, []);
  assert.equal(result.primaryResume, null);
});

test("a preserved shared copy remains openable after its original is removed", async () => {
  const f = fixture([], ["copy"], [{ document_id: "selected", storage_path: "copy" }]);
  assert.equal((await f.read(material([document("selected")]))).primaryResume?.id, "selected");
  assert.deepEqual(f.reads, ["copy"]);
});

test("a missing preserved copy is not advertised as downloadable", async () => {
  const f = fixture([], ["selected"], [{ document_id: "selected", storage_path: "gone" }]);
  assert.deepEqual((await f.read(material([document("selected")]))).documents, []);
});

test("deleted, private, or missing primary resumes never revive via legacy fields", async () => {
  for (const patch of [{ is_deleted: true }, { is_public: false }, {}]) {
    const f = fixture([document("current", { is_primary: true, ...patch })], ["legacy"]);
    const result = await f.read(null);
    assert.equal(result.primaryResume, null);
    assert.equal(result.legacyResume, null);
  }
  assert.equal((await fixture([], ["legacy"]).read(null)).legacyResume?.storagePath, "legacy");
});

test("another candidate's material is rejected before file access", async () => {
  const f = fixture([]);
  await assert.rejects(f.read({ ...material([]), talent_id: "other" }), /owner mismatch/);
  assert.deepEqual(f.reads, []);
});

test("malformed generated data without a file is not listed", async () => {
  const f = fixture([document("broken", { is_primary: true, origin_type: "harper_generated_resume", structured_content: null })], []);
  assert.equal((await f.read(null)).primaryResume, null);
});

// Execute the real company access functions with isolated auth/storage dependencies.
// This checks old document-ID requests, not only the profile's filtered list.
function access(f: ReturnType<typeof fixture>, shared: RoleMaterial | null) {
  const source = readFileSync("src/lib/org/server.ts", "utf8");
  const start = source.indexOf("async function readOrgResumeFiles(");
  const end = source.indexOf("export async function createOrgWorkspace", start);
  const compiled = { exports: {} as { openOrgResume: (args: Record<string, unknown>) => Promise<{url: string}> } };
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  vm.runInNewContext(ts.transpileModule(source.slice(start, end), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: compiled, exports: compiled.exports, URLSearchParams, console,
    getSupabaseAdmin: () => f.admin, normalizeText: (value: unknown) => String(value ?? "").trim(),
    assertOrgWorkspacePermission: async () => {}, assertOrgTalentVisibleInWorkspace: async () => {},
    assertNoPendingCompanyIntroCompanyAction: async () => {}, fetchOrgTalentDetail: async () => {},
    resolveRoleSharedMaterials: async () => shared, readCompanyResumeFiles, OrgHttpError: HttpError, TALENT_RESUME_BUCKET: "resumes",
  });
  return (documentId?: string) => compiled.exports.openOrgResume({ user: { id: "viewer" }, workspaceId: "workspace", talentId: "owner", roleId: "role", kind: "storage", documentId });
}

test("resume access rejects old automatic snapshot IDs and opens only the current primary", async () => {
  const open = access(fixture([document("current", { is_primary: true })], ["current", "old"]), material([document("old")], { defaultAcceptance: true }));
  await assert.rejects(open("old"), { status: 404 });
  assert.equal((await open("current")).url, "https://files.test/current");
  assert.equal((await open()).url, "https://files.test/current");
});

test("explicit material access keeps role and document IDs and excludes other resumes", async () => {
  const open = access(fixture([document("current", { is_primary: true }), document("selected")]), material([document("selected")]));
  await assert.rejects(open("current"), { status: 404 });
  const url = new URL((await open("selected")).url, "https://app.test");
  assert.equal(url.pathname, "/api/org/material-document");
  assert.equal(url.searchParams.get("materialId"), "accepted");
  assert.equal(url.searchParams.get("documentId"), "selected");
  assert.equal(url.searchParams.get("roleId"), "role");
});

function downloadRoute(f: ReturnType<typeof fixture>, shared: RoleMaterial | null, revokeDuringExport = false) {
  let current = shared;
  let exports = 0;
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  const dependencies: Record<string, unknown> = {
    "@/lib/server/candidateAccess": { requireAuthenticatedUser: async () => ({ id: "viewer" }), getSupabaseAdmin: () => f.admin },
    "@/lib/org/server": { fetchOrgTalentDetail: async () => {}, OrgHttpError: HttpError },
    "@/lib/career/roleMaterials/store": { resolveRoleSharedMaterials: async () => current },
    "@/lib/career/roleMaterials/company": { readCompanyResumeFiles },
    "@/lib/career/roleMaterials/export": { exportRoleMaterialDocument: async () => {
      exports++;
      if (revokeDuringExport) current = null;
      return { bytes: new Uint8Array([1, 2, 3]), fileName: "resume.pdf", contentType: "application/pdf" };
    } },
  };
  const compiled = { exports: {} as { GET: (request: unknown) => Promise<Response> } };
  vm.runInNewContext(ts.transpileModule(readFileSync("src/app/api/org/material-document/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: compiled, exports: compiled.exports, Response, Uint8Array, encodeURIComponent,
    require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return { get: (documentId: string) => compiled.exports.GET({ nextUrl: new URL(`https://app.test/api/org/material-document?workspaceId=workspace&talentId=owner&roleId=role&materialId=accepted&documentId=${documentId}`) }), exports: () => exports };
}

test("direct material download rejects old automatic snapshots before exporting bytes", async () => {
  const route = downloadRoute(fixture([document("current", { is_primary: true })], ["current", "old"]), material([document("old")], { defaultAcceptance: true }));
  assert.equal((await route.get("old")).status, 404);
  assert.equal(route.exports(), 0);
});

test("direct material download rechecks the accepted material before sending bytes", async () => {
  const f = fixture([document("selected")]);
  const shared = material([document("selected")]);
  const available = downloadRoute(f, shared);
  assert.equal((await available.get("selected")).status, 200);
  const revoked = downloadRoute(f, shared, true);
  assert.equal((await revoked.get("selected")).status, 404);
  assert.equal(revoked.exports(), 1);
});

test("only explicitly selected supporting documents accompany a role resume", async () => {
  const selected = document("resume");
  const portfolio = document("portfolio", { kind: "document", is_public: false });
  const f = fixture([selected, portfolio, document("unselected")]);
  assert.deepEqual((await f.read(material([selected, portfolio]))).documents.map(d => d.id), ["resume", "portfolio"]);
});

test("a role with only a supporting attachment still falls back to the current primary resume", async () => {
  const supporting = document("portfolio", { kind: "document", is_public: false });
  const f = fixture([supporting, document("current", { is_primary: true })]);
  const shared = material([supporting]);
  const files = await f.read(shared);
  assert.equal(files.primaryResume?.id, "current");
  assert.deepEqual(files.materialDocumentIds, ["portfolio"]);
  assert.equal((await access(f, shared)("current")).url, "https://files.test/current");
  assert.equal((await downloadRoute(f, shared).get("current")).status, 404);
});

test("a generated primary resume remains available without an uploaded PDF and retains role scope", async () => {
  const generated = document("generated", { is_primary: true, storage_path: null, origin_type: "harper_generated_resume",
    structured_content: { schema_version: 1, content: { language: "en", basics: { name: "Candidate" } } } });
  const f = fixture([generated], []);
  assert.equal((await f.read(null)).primaryResume?.id, "generated");
  const url = new URL((await access(f, null)("generated")).url, "https://app.test");
  assert.equal(url.pathname, "/org/resume");
  assert.equal(url.searchParams.get("roleId"), "role");
});
