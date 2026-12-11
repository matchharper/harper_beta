import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { normalizeCareerPromptLocale } from "../../../../lib/career/promptLocale";
import { DEFAULT_TALENT_PROFILE_VISIBILITY } from "../../../../lib/talentOnboarding/models";
import {
  normalizeTalentBlockedCompanies,
  normalizeTalentEngagementTypes,
  sanitizeTalentProfileVisibility,
} from "../../../../lib/talentOnboarding/stateStore";

type Lookup = (names: string[]) => Promise<string[]>;

/** The settings route with its own normalizers and fakes for auth, storage and the posting lookup. */
function harness(options: { existing?: string[] | null; lookup?: Lookup } = {}) {
  const admin = { fixture: "talent admin" };
  const lookups: string[][] = [];
  const saves: string[][] = [];
  const errors: unknown[][] = [];
  const existing =
    options.existing === null
      ? null
      : {
          profile_visibility: "open_to_matches",
          blocked_companies: options.existing ?? [],
          engagement_types: [],
          preferred_locale: "ko",
          setting_locale: null,
          updated_at: "2026-12-10T00:00:00.000Z",
        };
  const dependencies: Record<string, unknown> = {
    "next/server": {
      NextResponse: {
        json: (body: unknown, init?: { status?: number }) => ({
          body,
          status: init?.status ?? 200,
        }),
      },
    },
    "@/lib/supabaseServer": {
      getRequestUser: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
    },
    "@/lib/talentOnboarding/server": {
      DEFAULT_TALENT_PROFILE_VISIBILITY,
      ensureTalentUserRecord: async () => undefined,
      fetchTalentSetting: async () => existing,
      getTalentSupabaseAdmin: () => admin,
      normalizeTalentBlockedCompanies,
      normalizeTalentEngagementTypes,
      sanitizeTalentProfileVisibility,
      upsertTalentSetting: async (args: {
        profileVisibility: string;
        blockedCompanies: string[];
        engagementTypes: string[];
      }) => {
        saves.push(Array.from(args.blockedCompanies));
        return {
          profile_visibility: args.profileVisibility,
          blocked_companies: args.blockedCompanies,
          engagement_types: args.engagementTypes,
          preferred_locale: "ko",
          setting_locale: null,
          updated_at: "2026-12-11T00:00:00.000Z",
        };
      },
    },
    "@/lib/career/promptLocale": { normalizeCareerPromptLocale },
    "@/lib/talentOnboarding/activityEvents": {
      buildProfileVisibilityActivity: () => {
        throw new Error("These saves keep the profile visibility");
      },
      insertTalentActivityEvent: async () => {
        throw new Error("These saves keep the profile visibility");
      },
    },
    "@/lib/officialJobs/companyNameAliases": {
      resolvePostingAliasCompanies: async (client: unknown, names: string[]) => {
        assert.equal(client, admin);
        lookups.push(Array.from(names));
        return (options.lookup ?? (async () => []))(Array.from(names));
      },
    },
  };
  const source = ts.transpileModule(
    readFileSync(new URL("./route.ts", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }
  ).outputText;
  const loaded = {
    exports: {} as {
      POST: (req: unknown) => Promise<{ status: number; body: any }>;
    },
  };
  vm.runInNewContext(source, {
    Error,
    module: loaded,
    exports: loaded.exports,
    console: { error: (...args: unknown[]) => errors.push(args), warn() {}, log() {} },
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return {
    post: (body: Record<string, unknown>) =>
      loaded.exports.POST({
        json: async () => body,
        cookies: { get: () => undefined },
      }),
    lookups,
    saves,
    errors,
  };
}

test("a new posting alias is saved as typed, followed by the real company behind it", async () => {
  const h = harness({
    existing: ["Globex"],
    lookup: async (names) =>
      names.includes("Seoul AI agent startup") ? ["Northwind Labs"] : [],
  });
  const response = await h.post({
    profileVisibility: "open_to_matches",
    profileVisibilitySource: "profile_settings",
    blockedCompanies: ["Globex", "Seoul AI agent startup"],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(h.lookups, [["Seoul AI agent startup"]]);
  const expected = ["Globex", "Seoul AI agent startup", "Northwind Labs"];
  assert.deepEqual(h.saves, [expected]);
  assert.deepEqual(Array.from(response.body.settings.blockedCompanies), expected);
});

test("only names new in this save are looked up, and a real name already listed is not added twice", async () => {
  const h = harness({
    existing: ["Seoul AI agent startup", "northwind labs"],
    lookup: async (names) =>
      names.includes("Fintech scale-up in Pangyo")
        ? ["Contoso Pay", "Northwind Labs"]
        : [],
  });
  await h.post({
    profileVisibility: "open_to_matches",
    blockedCompanies: [
      "seoul ai agent startup",
      "northwind labs",
      "Fintech scale-up in Pangyo",
    ],
  });
  assert.deepEqual(h.lookups, [["Fintech scale-up in Pangyo"]]);
  assert.deepEqual(h.saves[0], [
    "seoul ai agent startup",
    "northwind labs",
    "Fintech scale-up in Pangyo",
    "Contoso Pay",
  ]);

  // A removal, and a save that leaves the list alone, add no name: nothing to look up.
  await h.post({ profileVisibility: "open_to_matches", blockedCompanies: ["Seoul AI agent startup"] });
  await h.post({ engagementTypes: [] });
  assert.equal(h.lookups.length, 1);
  assert.deepEqual(h.saves.slice(1), [
    ["Seoul AI agent startup"],
    ["Seoul AI agent startup", "northwind labs"],
  ]);
});

test("a failed lookup still saves the names as typed, and the failure is logged", async () => {
  const h = harness({
    existing: null,
    lookup: async () => {
      throw new Error("official_jobs read failed");
    },
  });
  // A first save: no settings row yet.
  const response = await h.post({ blockedCompanies: ["Seoul AI agent startup"] });
  assert.equal(response.status, 200);
  assert.deepEqual(h.lookups, [["Seoul AI agent startup"]]);
  assert.deepEqual(h.saves, [["Seoul AI agent startup"]]);
  assert.deepEqual(Array.from(response.body.settings.blockedCompanies), [
    "Seoul AI agent startup",
  ]);
  assert.equal(h.errors.length, 1);
  assert.match(String(h.errors[0][0]), /Posting alias lookup failed/);
  assert.match(JSON.stringify(h.errors[0][1]), /official_jobs read failed/);
});
