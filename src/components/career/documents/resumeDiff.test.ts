import assert from "node:assert/strict";
import test from "node:test";
import type { ResumeContent } from "@/lib/resumes/schema";
import { diffResume, resumeBlockKey, resumeEntryGroups, writtenTextBlocks } from "./resumeDiff";

const base: ResumeContent = {
  language: "ko",
  basics: { name: "김하퍼", email: "harper@example.com", links: [{ label: "GitHub", url: "https://github.com/harper" }] },
  education: [{ id: "edu-1", title: "컴퓨터공학 학사", organization: "한국대학교", period: "2014 - 2018" }],
  experience: [
    {
      id: "exp-1",
      title: "백엔드 엔지니어",
      organization: "토스",
      period: "2021 - 현재",
      location: "서울",
      bullets: ["정산 시스템 운영", "결제 API 설계"],
    },
    { id: "exp-2", title: "서버 개발자", organization: "라인", period: "2018 - 2021", bullets: ["메시지 큐 이전"] },
  ],
  projects: [{ id: "prj-1", title: "오픈소스 기여", description: "Kafka 클라이언트 버그 수정" }],
  skills: [{ id: "skill-1", title: "언어", items: ["Kotlin", "Java"] }],
  additional_sections: [{ id: "add-1", title: "수상", entries: [{ id: "awd-1", title: "사내 해커톤 1위" }] }],
};

const edit = (change: (draft: ResumeContent) => void) => {
  const draft = structuredClone(base);
  change(draft);
  return draft;
};

test("the same resume has nothing to mark", () => {
  assert.deepEqual(diffResume(base, structuredClone(base)), []);
});

test("a rewritten bullet marks that bullet alone", () => {
  const next = edit((draft) => {
    draft.experience![0].bullets![0] = "초당 2천 건 정산 시스템 운영";
  });
  assert.deepEqual(diffResume(base, next), [resumeBlockKey.bullet("exp-1", 0)]);
});

test("a bullet added on top does not mark the bullets it pushed down", () => {
  const next = edit((draft) => {
    draft.experience![0].bullets!.unshift("결제 장애 대응 체계 구축");
  });
  assert.deepEqual(diffResume(base, next), [resumeBlockKey.bullet("exp-1", 0)]);
});

test("a changed field marks that field; a removed one marks the entry", () => {
  const renamed = edit((draft) => {
    draft.experience![1].title = "서버 엔지니어";
    draft.experience![1].period = "2018 - 2020";
  });
  assert.deepEqual(diffResume(base, renamed), [
    resumeBlockKey.field("exp-2", "title"),
    resumeBlockKey.field("exp-2", "period"),
  ]);

  const cleared = edit((draft) => {
    delete draft.experience![0].location;
  });
  assert.deepEqual(diffResume(base, cleared), [resumeBlockKey.entry("exp-1")]);

  const dropped = edit((draft) => {
    draft.experience![0].bullets!.pop();
  });
  assert.deepEqual(diffResume(base, dropped), [resumeBlockKey.entry("exp-1")]);
});

test("bullets put in another order mark the entry", () => {
  const next = edit((draft) => {
    draft.experience![0].bullets!.reverse();
  });
  assert.deepEqual(diffResume(base, next), [resumeBlockKey.entry("exp-1")]);
});

test("a new entry is marked whole and leaves its neighbours alone", () => {
  const next = edit((draft) => {
    draft.experience!.unshift({ id: "exp-3", title: "테크 리드", organization: "당근", bullets: ["팀 구성"] });
  });
  assert.deepEqual(diffResume(base, next), [resumeBlockKey.entry("exp-3")]);
});

test("a removed entry marks the heading of its section", () => {
  const next = edit((draft) => {
    draft.experience!.pop();
  });
  assert.deepEqual(diffResume(base, next), [resumeBlockKey.section("experience")]);
});

test("a moved entry is the only one marked", () => {
  const three = edit((draft) => {
    draft.experience!.push({ id: "exp-3", title: "인턴", organization: "네이버" });
  });
  const next = edit((draft) => {
    draft.experience = [three.experience![2], three.experience![0], three.experience![1]];
  });
  assert.deepEqual(diffResume(three, next), [resumeBlockKey.entry("exp-3")]);
});

test("name, contact, skills and added sections", () => {
  const next = edit((draft) => {
    draft.basics.name = "김하퍼 (Harper Kim)";
    draft.basics.links = [{ label: "GitHub", url: "https://github.com/harper-kim" }];
    draft.skills![0].items.push("Go");
    draft.skills!.push({ id: "skill-2", title: "인프라", items: ["AWS"] });
    draft.additional_sections![0].title = "수상 및 발표";
    draft.additional_sections![0].entries.push({ id: "awd-2", title: "if(kakao) 발표" });
  });
  assert.deepEqual(diffResume(base, next), [
    resumeBlockKey.name,
    resumeBlockKey.contact,
    resumeBlockKey.skill("skill-1"),
    resumeBlockKey.skill("skill-2"),
    resumeBlockKey.section("additional/add-1"),
    resumeBlockKey.entry("awd-2"),
  ]);
});

test("a section that appears is marked with its entries; one written in another language renames its headings", () => {
  const before = edit((draft) => {
    delete draft.projects;
  });
  assert.deepEqual(diffResume(before, base), [resumeBlockKey.section("projects"), resumeBlockKey.entry("prj-1")]);

  const english = edit((draft) => {
    draft.language = "en";
  });
  assert.deepEqual(diffResume(base, english), [
    resumeBlockKey.section("education"),
    resumeBlockKey.section("experience"),
    resumeBlockKey.section("projects"),
    resumeBlockKey.section("skills"),
  ]);
});

test("entries saved without ids are compared by their place", () => {
  const plain: ResumeContent = {
    language: "en",
    basics: { name: "Harper Kim" },
    experience: [{ title: "Engineer", organization: "Acme", bullets: ["Shipped billing"] }],
  };
  const next = structuredClone(plain);
  next.experience![0].bullets = ["Shipped billing", "Cut p95 latency by 40%"];
  assert.deepEqual(diffResume(plain, next), [resumeBlockKey.bullet("experience#0", 1)]);
});

test("sections come in the order the resume shows them, without empty ones", () => {
  const groups = resumeEntryGroups({ ...base, extracurricular: [] });
  assert.deepEqual(
    groups.map((group) => [group.key, group.title, group.organizationFirst]),
    [
      ["education", "학력", true],
      ["experience", "경력", true],
      ["projects", "프로젝트", false],
      ["additional/add-1", "수상", false],
    ]
  );
});

test("text blocks: only the ones newly written, wherever the rest moved", () => {
  const before = ["지원 동기", "결제 인프라를 5년간 운영했습니다.", "감사합니다."];
  assert.deepEqual(writtenTextBlocks(before, before), []);
  assert.deepEqual(
    writtenTextBlocks(before, ["지원 동기", "토스의 정산 문제에 끌렸습니다.", "결제 인프라를 5년간 운영했습니다.", "감사합니다."]),
    [1]
  );
  assert.deepEqual(writtenTextBlocks(before, ["지원 동기", "결제 인프라를 6년간 운영했습니다."]), [1]);
  assert.deepEqual(writtenTextBlocks(["같은 줄"], ["같은 줄", "같은 줄"]), [1]);
});
