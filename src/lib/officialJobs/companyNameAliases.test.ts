import assert from "node:assert/strict";
import test from "node:test";
import {
  companyNameAliasKey,
  resolvePostingAliasCompanies,
} from "./companyNameAliases";

type PostingRow = {
  id: string;
  company_name: string;
  is_published: boolean;
  role_id: string | null;
  role: {
    name: string;
    source_type: string;
    source_provider: string | null;
    source_job_id: string | null;
    information: unknown;
    company: { company_name: string } | null;
  } | null;
};

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function posting(
  n: number,
  companyName: string,
  realName: string,
  extra: {
    isPublished?: boolean;
    information?: unknown;
    roleName?: string;
    withoutRole?: boolean;
  } = {}
): PostingRow {
  return {
    id: id(n),
    company_name: companyName,
    is_published: extra.isPublished ?? true,
    role_id: extra.withoutRole ? null : id(1000 + n),
    role: extra.withoutRole
      ? null
      : {
          name: extra.roleName ?? "Backend Engineer",
          source_type: "internal",
          source_provider: null,
          source_job_id: null,
          information: extra.information ?? {},
          company: { company_name: realName },
        },
  };
}

/** official_jobs over rows in memory: the query shape the resolver uses (select, not-null role, order, range). */
function admin(rows: PostingRow[], options: { error?: string } = {}) {
  const reads: Array<{ select: string; notNull: string[]; from: number; to: number }> = [];
  const client = {
    from(table: string) {
      assert.equal(table, "official_jobs");
      const read = { select: "", notNull: [] as string[], from: 0, to: 0 };
      const query = {
        select(columns: string) {
          read.select = columns;
          return query;
        },
        not(column: string, operator: string, value: unknown) {
          assert.equal(operator, "is");
          assert.equal(value, null);
          read.notNull.push(column);
          return query;
        },
        order(column: string, settings: { ascending: boolean }) {
          assert.equal(column, "id");
          assert.equal(settings.ascending, true);
          return query;
        },
        async range(from: number, to: number) {
          read.from = from;
          read.to = to;
          reads.push(read);
          if (options.error) return { data: null, error: { message: options.error } };
          const kept = rows
            .filter((row) => !read.notNull.includes("role_id") || row.role_id !== null)
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(from, to + 1);
          return { data: kept, error: null };
        },
      };
      return query;
    },
  };
  return { client: client as any, reads };
}

test("a posting alias resolves to the real name of the company behind it", async () => {
  const { client, reads } = admin([
    posting(1, "Seoul AI agent startup", "Northwind Labs"),
    posting(2, "Fintech scale-up in Pangyo", "Contoso Pay"),
  ]);
  assert.deepEqual(
    await resolvePostingAliasCompanies(client, ["Seoul AI agent startup"]),
    ["Northwind Labs"]
  );
  // Postings with a Role only, each read with its Role's company.
  assert.deepEqual(reads[0].notNull, ["role_id"]);
  assert.match(reads[0].select, /company_workspace\(company_name\)/);
});

test("case, spacing and width do not matter, but only a whole name matches", async () => {
  const { client } = admin([
    posting(1, "Seoul AI agent startup", "Northwind Labs"),
    posting(2, "Acme-backed AI startup", "Globex"),
  ]);
  for (const typed of [
    "  seoul   AI agent STARTUP ",
    "Ｓｅｏｕｌ AI agent startup",
    "Seoul\u200B AI agent startup",
  ]) {
    assert.deepEqual(await resolvePostingAliasCompanies(client, [typed]), [
      "Northwind Labs",
    ]);
  }
  // "Acme" is a part of "Acme-backed AI startup", not that name (incident #171).
  for (const typed of ["Acme", "AI startup", "Seoul AI agent"]) {
    assert.deepEqual(await resolvePostingAliasCompanies(client, [typed]), []);
  }
  assert.equal(companyNameAliasKey(" Ｎｏｒｔｈｗｉｎｄ  LABS "), "northwind labs");
});

test("a posting that carries its company's real name adds nothing", async () => {
  const { client } = admin([posting(1, "Northwind Labs", "Northwind Labs")]);
  assert.deepEqual(
    await resolvePostingAliasCompanies(client, ["northwind labs"]),
    []
  );
  // Written differently from how the checks compare it, the real name is still worth saving.
  assert.deepEqual(
    await resolvePostingAliasCompanies(client, ["Northwind  Labs"]),
    ["Northwind Labs"]
  );
});

test("unpublished postings count, postings of test-only Roles do not", async () => {
  const { client } = admin([
    posting(1, "Seoul AI agent startup", "Northwind Labs", { isPublished: false }),
    posting(2, "Robotics team in Busan", "Fixture Robotics", {
      information: { testOnly: true },
    }),
    posting(3, "Robotics team in Busan", "Fixture Robotics Two", {
      information: { testOnly: "yes" },
    }),
    posting(4, "Robotics team in Busan", "Fixture Robotics Three", {
      roleName: "[TEST] Robotics Engineer",
    }),
    posting(5, "Robotics team in Busan", "Old posting company", {
      withoutRole: true,
    }),
  ]);
  assert.deepEqual(
    await resolvePostingAliasCompanies(client, [
      "Seoul AI agent startup",
      "Robotics team in Busan",
    ]),
    ["Northwind Labs"]
  );
});

test("a name that postings of several companies share blocks all of them, each once", async () => {
  const warnings: unknown[][] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    const { client } = admin([
      posting(1, "Seoul AI agent startup", "Northwind Labs"),
      posting(2, "Seoul AI agent startup", "Contoso AI"),
      posting(3, "Seoul AI agent startup", "Northwind Labs"),
      posting(4, "Northwind careers", "northwind labs"),
    ]);
    assert.deepEqual(
      await resolvePostingAliasCompanies(client, [
        "Seoul AI agent startup",
        "Northwind careers",
      ]),
      ["Contoso AI", "Northwind Labs"]
    );
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0][0]), /several companies/);
  } finally {
    console.warn = warn;
  }
});

test("every page of postings is read, and a failed read throws", async () => {
  const rows = Array.from({ length: 1000 }, (_, i) =>
    posting(i + 1, `Hiring team ${i + 1}`, `Company ${i + 1}`)
  );
  rows.push(posting(5000, "Seoul AI agent startup", "Northwind Labs"));
  const { client, reads } = admin(rows);
  assert.deepEqual(
    await resolvePostingAliasCompanies(client, ["Seoul AI agent startup"]),
    ["Northwind Labs"]
  );
  assert.deepEqual(
    reads.map((read) => [read.from, read.to]),
    [
      [0, 999],
      [1000, 1999],
    ]
  );

  const empty = admin([]);
  assert.deepEqual(await resolvePostingAliasCompanies(empty.client, ["  "]), []);
  assert.equal(empty.reads.length, 0, "nothing to look up reads nothing");

  const failing = admin([], { error: "permission denied" });
  await assert.rejects(
    resolvePostingAliasCompanies(failing.client, ["Seoul AI agent startup"]),
    /permission denied/
  );
});
