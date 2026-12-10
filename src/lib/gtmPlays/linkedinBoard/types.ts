/**
 * 링크드인 공고 현황 (/ops/gtm-plays 탭 6): what the board keeps. One row of ops_linkedin_job_board per key:
 * `project:<Recruiter project id>` (a BoardProject), `meta`, `harper` and `advice`. A sync from the Recruiter
 * screens (docs/scheduled/linkedin-jobs-board-sync-ko.md) writes them; the screen only reads.
 *
 * Words: 공고 = a LinkedIn job. 프로젝트 = a Recruiter project, one row of the board (it can hold several jobs over
 * time). 칸 = a Recruiter job slot. Harper 페이지 = matchharper.com/jobs/{slug}.
 */

/** 실명 1:1 · 가린 이름 1:1 · 묶음 1:N (no single company behind it). */
export type BoardGroup = "real" | "masked" | "bundle";

/** A day of the project report: [Total views, Total apply clicks], or null when the report skipped the whole day. */
export type LiReportDay = [views: number, clicks: number] | null;

/** [ISO time, the open job's posted day, its cumulative views in the Jobs list, the report's views of that UTC day then]. */
export type BoardObservation =
  | [at: string, posted: string, views: number]
  | [at: string, posted: string, views: number, reportToday: number];

/** repost = the same job posted again as it was · edit = its title or text changed · role = it became another job. */
export type BoardEventKind = "repost" | "edit" | "role";
export type BoardEvent = { d: string; kind: BoardEventKind; note?: string };

/** What a posting showed on LinkedIn, kept from the day it was first seen (title from daily records before 12/3). */
export type BoardContent = { title?: string; body?: string; slug?: string | null };

export type BoardProject = {
  /** Recruiter project id (talent/hire/{id}, talent/reports/projects/{id}). */
  id: string;
  /** Recruiter project name. */
  project: string;
  status: "open" | "closed";
  /**
   * When it is closed: the day LinkedIn closed its last job once its report is read (`closeChecked`); before that, the
   * day of the read that no longer listed it, so LinkedIn closed it that day or before.
   */
  closedOn: string | null;
  /** `closedOn` is the day LinkedIn closed it, from its report (closes before 12/6 and list-only closes lack it). */
  closeChecked?: boolean;
  /** The Harper page the job's apply link opens. */
  slug: string | null;
  group: BoardGroup;
  /** The company behind the Harper page (null for 묶음). */
  company: string | null;
  /** The company name the LinkedIn job shows. */
  shownAs: string | null;
  /** The Harper page was in the one-screen A/B (ended 12/10; the board still marks it). */
  ab: boolean;
  /** The current job's title on LinkedIn. */
  title: string;
  /** The current job's posted day. */
  posted: string;
  /** The day LinkedIn closes the current job. */
  expires: string | null;
  /** Cumulative views of the current job in the Jobs list. */
  listViews: number | null;
  /** Every job of the project: [posted, closed or null while open]. */
  periods: Array<[string, string | null]>;
  /** The project report by day (report days are UTC days). A day missing from the object was not read. */
  li: Record<string, LiReportDay>;
  /**
   * Each sync's cumulative views of the job open then: [ISO time, that job's posted day, views, the report's views of
   * that UTC day as read in the same sync]. The last one makes filling a skipped day exact; reads before 12/5 lack it.
   */
  obs: BoardObservation[];
  /**
   * When the report of this project was last read (the sync's `observedAt`). That UTC day of the report is still being
   * counted, and a project read earlier than the others shows its numbers as of then.
   */
  readAt?: string | null;
  /** When the posting's text was last read (an edit seen later is dated between that read and the one that saw it). */
  postReadAt?: string | null;
  /**
   * A read of the text that was only the start of the text kept, held back for one read: a page read before it finished
   * drawing, or the end deleted. The next read with the same shorter text records the deletion; any other clears it.
   */
  cutRead?: { at: string; body: string } | null;
  events: BoardEvent[];
  /** What each posting showed, by its posted day (or by the day an edit was seen). */
  content: Record<string, BoardContent>;
  /** First report day read for this project, when older days could not be read. */
  liFrom: string | null;
};

/** Harper numbers of a page on a KST day: [arrivals, signups, delegated, signups under 3 days old, of those delegated]. */
export type HarperDay = [number, number, number, number, number];

export type BoardHarper = {
  /** When these numbers were counted (the sync time). */
  asOf: string;
  /** Pages, in the order multiA / multiS refer to them. */
  slugs: string[];
  pages: Record<string, Record<string, HarperDay>>;
  /** Browsers that arrived on more than one page: [[page index, KST day], …]. */
  multiA: Array<Array<[number, string]>>;
  /**
   * People who signed up through more than one page: [[page index, KST day, delegated 0|1, signed up under 3 days before
   * the count 0|1], …]. Counts before 12/5 lack the last value.
   */
  multiS: Array<Array<[number, string, number] | [number, string, number, number]>>;
};

export type BoardAdviceItem = { lead: string; body: string; refs: Array<[projectId: string, note: string]> };
/**
 * The TL;DR. `asOf` is the board's last update it was written from (a press of 업데이트 하기 writes it after saving the
 * numbers); a later update makes it older than the numbers on screen.
 */
export type BoardAdvice = { generatedAt: string; asOf?: string; basis?: string; items: BoardAdviceItem[] };

/** A project the last read could not read, and why (in the screen's words). */
export type BoardMiss = { id: string; name: string; reason: string };

export type BoardMeta = {
  updatedAt: string | null;
  slots: { used: number; total: number } | null;
  /**
   * The last read of the whole Jobs list (`complete: true`): new postings, closed projects, slots and deadlines are as of
   * then. Null before 12/5.
   */
  listAt?: string | null;
  /** The projects the last read missed. Saved by the read that knew (the button); cleared by a read that missed none. */
  missed?: { at: string; list: BoardMiss[] } | null;
};

export type BoardDocument = BoardMeta & {
  projects: BoardProject[];
  harper: BoardHarper | null;
  advice: BoardAdvice | null;
};
