import { useEffect } from "react";
import type { ReactNode } from "react";
import { cx } from "@/components/ops/theme";
import type { AgentPeriodInput } from "@/lib/gtmPlays/agent/period";
import type {
  CompanyCell, CompanyRow, CompanyTable, CustomerColumn, OutsideColumn, SourcingLine, SourcingNumbers,
} from "@/lib/gtmPlays/agent/companyNumbers";
import { ratePercent } from "@/lib/gtmPlays/rate";
import type { AgentCompanyNumbers as CompanyNumbersResult } from "@/lib/gtmPlays/agent/companyNumbers.server";
import { useGtmAction } from "../api";
import { ErrorNotice, Hint } from "../ui";
import { SOURCING_WAY_LABEL, usd } from "./labels";
import { Count, HeaderLabel } from "./numberCells";

/**
 * The same step has the same name in both tables (Shaun 11/22 16:38); each table counts what happens on its side
 * (16:54): outside, a company mail's events count mails ("N통"), the rest candidates (agent/companyNumbers.ts).
 */
const HINTS = {
  outside: "하퍼에 없는 회사예요. 후보가 동의하면 Ashley가 이름 없는 소개를 회사에 메일로 보내요.",
  customers: "이미 하퍼를 쓰는 회사예요. 회사 메일 없이 모든 일이 하퍼 안에서 오가요.",
  outsideCompany: "공고를 낸 회사예요(후보 메일의 공고에 적힌 이름). 회사 메일이 간 회사만 줄로 보이고, 공고만 간 회사는 합계에만 들어가요.",
  customerCompany: "하퍼에 공고를 올린 고객사예요(후보 메일에 적힌 이름). 등록된 이름이 다르면 마우스를 올리면 보여요.",
  received: "에이전트 메일로 이 회사 공고를 받은 후보 수예요. 합계에는 한 후보를 한 번만 세요.",
  mails: "Ashley가 회사에 보낸 메일 수예요(후보 수 아님). 후보가 동의하면 이름 없는 소개를 보내요. 한 회사에 하루 한 통이에요.",
  customerTold: "하퍼가 후보 대신 이 회사에 연락한 후보 수예요.",
  clicked: "회사가 메일 버튼으로 하퍼 페이지를 1초 넘게 본 메일 수예요. 메일을 열었는지는 알 수 없어요.",
  outsideAnswered: "회사가 답장한 회사 메일 수예요.",
  customerAnswered: "회사에 알린 후보 중 회사가 하퍼에서 한 번 이상 답한 후보 수예요.",
  relayed: "회사가 답장에 쓴 말을 Ashley가 후보에게 전한 후보 수예요. 이미 하퍼에 가입한 후보에게는 하퍼 대화로 전해요.",
  signedUp: "회사가 메일 버튼으로 하퍼에 가입한 메일 수예요.",
  outsideRequested: "회사 메일로 가입한 회사가 하퍼에서 이 후보에게 연결을 요청한 후보 수예요.",
  customerRequested: "회사가 하퍼에서 이 후보에게 연결을 요청한 후보 수예요.",
  outsideConnected: "회사의 연결 요청을 후보가 확인해 연결된 후보 수예요. 가장 중요한 숫자예요.",
  customerConnected: "이 회사와 하퍼에서 연결된 후보 수예요. 가장 중요한 숫자예요.",
  delivery: "반송 / 스팸 신고 / 수신 거부된 회사 메일 수예요. 스팸 신고가 한 건이라도 오면 회사 메일을 모두 멈춰요.",
  customerInterested: "이 회사 공고를 하퍼에서 저장하거나 지원한 후보 수예요(회사 연결까지 간 후보 포함).",
  messages: "후보 → 회사 / 회사 → 후보 메시지 수예요(이 칸만 후보 수가 아니에요). 취소된 건 빼요.",
} as const;

/** 회사 소싱 (11/23): every number here counts companies (one hiring post each), not candidates or mails. */
const SOURCING_HINTS = {
  sourcing: "채용 글을 올린 회사를 찾아 그 회사의 대표·리더에게 보낸 회사 메일이에요. 숫자는 모두 회사 수예요.",
  way: "회사를 찾은 길이에요. LinkedIn 채용 글은 회사를 찾는 검색, 후보 검색에서 찾은 대표는 후보를 찾다 만난 채용 중인 대표·리더예요.",
  found: "고른 기간에 찾은 회사예요(채용 글 하나에 한 번).",
  excluded: "메일을 보내지 않기로 한 회사예요(하퍼 고객사, 30일 안에 연락한 회사, 맞는 회원 0명 등). 이유별 수는 마우스를 올리면 보여요.",
  contacted: "회사 메일이 나간 회사예요.",
  clicked: "회사가 메일 버튼으로 하퍼 페이지를 1초 넘게 본 회사예요(가입 포함).",
  signedUp: "회사가 메일 버튼으로 하퍼에 가입한 회사예요. 괄호 안은 가입 ÷ 연락이에요.",
  companyRequested: "하퍼에서 후보에게 연결을 요청한 회사예요.",
  connected: "연결을 요청한 후보와 연결된 회사예요. 가장 중요한 숫자예요.",
  replied: "회사 메일에 답장한 회사예요.",
  delivery: "회사 메일이 반송 / 스팸 신고 / 수신 거부된 회사예요.",
  cost: "채용 글 검색부터 메일 쓰기까지 든 비용이에요. 채용 글 검색 비용은 'LinkedIn 채용 글' 줄과 합계에 들어가요. '후보 검색에서 찾은 대표' 줄은 그 회사에 든 비용만이에요(그 검색은 후보를 찾으려고 한 것이라 수치 · 후보의 사이트별에 한 번만 들어가요).",
} as const;

type Pick = (ids: string[], label: string) => void;

/** A number that opens its people in the log (the ids behind it); 0 opens no one, so it is plain text. */
function PickCell({ cell, label, onPick, title, strong }: { cell: CompanyCell; label: string; onPick: Pick; title?: string; strong?: boolean }) {
  return (
    <td className="px-2 py-1.5 text-right align-top">
      <PickNumber cell={cell} label={label} onPick={onPick} title={title}><Count n={cell.n} strong={strong} /></PickNumber>
    </td>
  );
}

function PickNumber({ cell, label, onPick, title, children }: { cell: CompanyCell; label: string; onPick: Pick; title?: string; children?: ReactNode }) {
  if (!cell.n) return <span className="px-1 tabular-nums text-neutral-muted">0</span>;
  return (
    <button type="button" title={title ?? "눌러서 이 후보들 보기"} onClick={() => onPick(cell.ids, label)} className="rounded px-1 tabular-nums hover:bg-bg-weak hover:underline">
      {children ?? cell.n}
    </button>
  );
}

/** A cell of company mails: the number is mails ("N통"), the click opens the candidates they were about. */
const mailTitle = (cell: CompanyCell) => `메일 ${cell.n}통 · 후보 ${cell.ids.length}명 · 눌러서 그 후보들 보기`;

function MailCell({ cell, label, onPick }: { cell: CompanyCell; label: string; onPick: Pick }) {
  return (
    <td className="px-2 py-1.5 text-right align-top">
      <PickNumber cell={cell} label={label} onPick={onPick} title={mailTitle(cell)}>{cell.n}통</PickNumber>
    </td>
  );
}

/** One table: 합계 first, then a row per company (Shaun 11/17: the total is the first row). */
function CompanyTableView<C extends string>({ table, scope, companyHint, columns, row, minWidth }: {
  table: CompanyTable<C>;
  /** The table's name for the 합계 row's log chip ("하퍼 고객사 합계 · 연결 요청"). */
  scope: string;
  companyHint: string;
  columns: ReactNode;
  row: (cells: Record<C, CompanyCell>, name: string, strong: boolean) => ReactNode;
  minWidth: string;
}) {
  const lines: Array<{ key: string; label: ReactNode; title?: string; name: string; cells: Record<C, CompanyCell>; strong: boolean }> = [
    { key: "total", label: "합계", name: `${scope} 합계`, cells: table.total, strong: true },
    ...table.companies.map((company: CompanyRow<C>) => ({
      key: company.key, label: company.name, name: company.name, cells: company.cells, strong: false,
      title: company.registeredName ? `하퍼에 등록된 이름: ${company.registeredName}` : undefined,
    })),
  ];
  return (
    <div className="overflow-x-auto">
      <table className={cx("w-full text-sm", minWidth)}>
        <thead className="text-left text-[12px] text-neutral-muted">
          <tr>
            <th className="py-1.5 pr-3 font-normal"><HeaderLabel label="회사" hint={companyHint} align="left" /></th>
            {columns}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-1000-a05">
          {lines.map((line) => (
            <tr key={line.key} className={cx(line.strong && "bg-bg-weak font-medium")}>
              <td className="py-1.5 pr-3" title={line.title}>{line.label}</td>
              {row(line.cells, line.name, line.strong)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const th = (label: string, hint: string) => (
  <th key={label} className="px-2 py-1.5 text-right font-normal"><HeaderLabel label={label} hint={hint} /></th>
);

function OutsideTable({ table, onPick }: { table: CompanyTable<OutsideColumn>; onPick: Pick }) {
  return (
    <CompanyTableView
      table={table}
      scope="하퍼 밖 회사"
      companyHint={HINTS.outsideCompany}
      minWidth="min-w-[1100px]"
      columns={(
        <>
          {th("공고 받은 후보", HINTS.received)}
          {th("회사 메일", HINTS.mails)}
          {th("회사 페이지 방문", HINTS.clicked)}
          {th("회사 답", HINTS.outsideAnswered)}
          {th("후보에게 전달", HINTS.relayed)}
          {th("회사 가입", HINTS.signedUp)}
          {th("회사가 연결 요청", HINTS.outsideRequested)}
          {th("회사 연결", HINTS.outsideConnected)}
          {th("반송/스팸 신고/수신 거부", HINTS.delivery)}
        </>
      )}
      row={(cells, name, strong) => (
        <>
          <PickCell cell={cells.received} label={`${name} · 공고 받은 후보`} onPick={onPick} strong={strong} />
          <MailCell cell={cells.mails} label={`${name} · 회사 메일`} onPick={onPick} />
          <MailCell cell={cells.clicked} label={`${name} · 회사 페이지 방문`} onPick={onPick} />
          <MailCell cell={cells.answered} label={`${name} · 회사 답`} onPick={onPick} />
          <PickCell cell={cells.relayed} label={`${name} · 후보에게 전달`} onPick={onPick} />
          <MailCell cell={cells.signedUp} label={`${name} · 회사 가입`} onPick={onPick} />
          <PickCell cell={cells.companyRequested} label={`${name} · 회사가 연결 요청`} onPick={onPick} />
          <PickCell cell={cells.connected} label={`${name} · 회사 연결`} onPick={onPick} strong />
          <td className="whitespace-nowrap px-2 py-1.5 text-right align-top tabular-nums" title="반송 / 스팸 신고 / 수신 거부 (메일 수)">
            <PickNumber cell={cells.bounced} label={`${name} · 반송`} onPick={onPick} title={mailTitle(cells.bounced)} />/
            <PickNumber cell={cells.complained} label={`${name} · 스팸 신고`} onPick={onPick} title={mailTitle(cells.complained)} />/
            <PickNumber cell={cells.unsubscribed} label={`${name} · 수신 거부`} onPick={onPick} title={mailTitle(cells.unsubscribed)} />통
          </td>
        </>
      )}
    />
  );
}

function CustomerTable({ table, onPick }: { table: CompanyTable<CustomerColumn>; onPick: Pick }) {
  const messageTitle = (cell: CompanyCell, who: string) => `${who} 메시지 ${cell.n}개 · 후보 ${cell.ids.length}명 · 눌러서 그 후보들 보기`;
  return (
    <CompanyTableView
      table={table}
      scope="하퍼 고객사"
      companyHint={HINTS.customerCompany}
      minWidth="min-w-[960px]"
      columns={(
        <>
          {th("공고 받은 후보", HINTS.received)}
          {th("관심·지원", HINTS.customerInterested)}
          {th("회사에 알린 후보", HINTS.customerTold)}
          {th("회사 답", HINTS.customerAnswered)}
          {th("회사가 연결 요청", HINTS.customerRequested)}
          {th("회사 연결", HINTS.customerConnected)}
          {th("하퍼 안 메시지", HINTS.messages)}
        </>
      )}
      row={(cells, name, strong) => (
        <>
          <PickCell cell={cells.received} label={`${name} · 공고 받은 후보`} onPick={onPick} strong={strong} />
          <PickCell cell={cells.interested} label={`${name} · 관심·지원`} onPick={onPick} />
          <PickCell cell={cells.told} label={`${name} · 회사에 알린 후보`} onPick={onPick} />
          <PickCell cell={cells.answered} label={`${name} · 회사 답`} onPick={onPick} />
          <PickCell cell={cells.companyRequested} label={`${name} · 회사가 연결 요청`} onPick={onPick} />
          <PickCell cell={cells.connected} label={`${name} · 회사 연결`} onPick={onPick} strong />
          <td className="whitespace-nowrap px-2 py-1.5 text-right align-top tabular-nums">
            <PickNumber cell={cells.toCompany} label={`${name} · 후보가 보낸 메시지`} onPick={onPick} title={messageTitle(cells.toCompany, "후보 쪽이 보낸")} />
            <span className="text-neutral-muted">/</span>
            <PickNumber cell={cells.toTalent} label={`${name} · 회사가 보낸 메시지`} onPick={onPick} title={messageTitle(cells.toTalent, "회사가 보낸")} />
          </td>
        </>
      )}
    />
  );
}

const COMPANIES_TITLE = "눌러서 이 회사들 보기";
const companiesTitle = (cell: CompanyCell) => `회사 ${cell.n}곳 · ${COMPANIES_TITLE}`;

/**
 * 회사 소싱: 합계 first, then a row per way the companies were found (agent/companyNumbers.ts tallySourcing). Every number
 * opens exactly its rows (the hiring posts' people) in the log.
 */
function SourcingTable({ numbers, onPick }: { numbers: SourcingNumbers; onPick: Pick }) {
  const lines: Array<{ key: string; label: string; line: SourcingLine; strong: boolean }> = [
    { key: "total", label: "합계", line: numbers.total, strong: true },
    ...numbers.rows.map((line) => ({ key: line.way ?? "", label: line.way ? SOURCING_WAY_LABEL[line.way] : "", line, strong: false })),
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-sm">
        <thead className="text-left text-[12px] text-neutral-muted">
          <tr>
            <th className="py-1.5 pr-3 font-normal"><HeaderLabel label="찾은 곳" hint={SOURCING_HINTS.way} align="left" /></th>
            {th("찾음", SOURCING_HINTS.found)}
            {th("제외", SOURCING_HINTS.excluded)}
            {th("연락", SOURCING_HINTS.contacted)}
            {th("페이지 방문", SOURCING_HINTS.clicked)}
            {th("가입 (가입률)", SOURCING_HINTS.signedUp)}
            {th("회사가 연결 요청", SOURCING_HINTS.companyRequested)}
            {th("회사 연결", SOURCING_HINTS.connected)}
            {th("답장", SOURCING_HINTS.replied)}
            {th("반송/스팸 신고/수신 거부", SOURCING_HINTS.delivery)}
            {th("비용", SOURCING_HINTS.cost)}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-1000-a05">
          {lines.map(({ key, label, line, strong }) => {
            const { cells } = line;
            const name = strong ? "회사 소싱 합계" : `회사 소싱 · ${label}`;
            const reasons = Object.entries(line.excludedBy).sort(([, a], [, b]) => b - a).map(([reason, n]) => `${reason} ${n}`).join(" · ");
            return (
              <tr key={key} className={cx(strong && "bg-bg-weak font-medium")}>
                <td className="py-1.5 pr-3">{label}</td>
                <PickCell cell={cells.found} label={`${name} · 찾음`} onPick={onPick} title={companiesTitle(cells.found)} strong={strong} />
                <PickCell cell={cells.excluded} label={`${name} · 제외`} onPick={onPick} title={reasons || companiesTitle(cells.excluded)} />
                <PickCell cell={cells.contacted} label={`${name} · 연락`} onPick={onPick} title={companiesTitle(cells.contacted)} />
                <PickCell cell={cells.clicked} label={`${name} · 페이지 방문`} onPick={onPick} title={companiesTitle(cells.clicked)} />
                <td className="whitespace-nowrap px-2 py-1.5 text-right align-top">
                  <PickNumber cell={cells.signedUp} label={`${name} · 가입`} onPick={onPick} title={companiesTitle(cells.signedUp)}>
                    <span className="font-medium tabular-nums">{cells.signedUp.n}</span>
                    {cells.contacted.n ? <span className="ml-1 text-[12px] text-neutral-muted">({ratePercent(cells.signedUp.n, cells.contacted.n)})</span> : null}
                  </PickNumber>
                </td>
                <PickCell cell={cells.companyRequested} label={`${name} · 회사가 연결 요청`} onPick={onPick} title={companiesTitle(cells.companyRequested)} />
                <PickCell cell={cells.connected} label={`${name} · 회사 연결`} onPick={onPick} title={companiesTitle(cells.connected)} strong />
                <PickCell cell={cells.replied} label={`${name} · 답장`} onPick={onPick} title={companiesTitle(cells.replied)} />
                <td className="whitespace-nowrap px-2 py-1.5 text-right align-top tabular-nums" title="반송 / 스팸 신고 / 수신 거부 (회사 수)">
                  <PickNumber cell={cells.bounced} label={`${name} · 반송`} onPick={onPick} title={companiesTitle(cells.bounced)} />/
                  <PickNumber cell={cells.complained} label={`${name} · 스팸 신고`} onPick={onPick} title={companiesTitle(cells.complained)} />/
                  <PickNumber cell={cells.unsubscribed} label={`${name} · 수신 거부`} onPick={onPick} title={companiesTitle(cells.unsubscribed)} />
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right align-top tabular-nums text-neutral-muted">{usd(line.costUsd)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div>
      <span className="mb-2 flex items-center gap-1 text-[13px] font-medium">{title}<Hint label={title} text={hint} /></span>
      {children}
    </div>
  );
}

/**
 * #5 수치 · 회사 (Shaun 11/22): what the period's candidates led to on the company side. First 회사 소싱 (11/23: the
 * companies found by their hiring posts and mailed by the company step, counted as companies), then 하퍼 밖 회사 (Ashley's company
 * mails to companies not on Harper, and what came of them) and 하퍼 고객사 (everything inside Harper between the
 * candidate's side and the customer), each 합계 first and then a row per company (agent/companyNumbers.ts). Every number
 * opens the people behind it in the log (`onPick` with their ids and a label for the log's chip). The panel around it
 * (title, period) is the caller's.
 */
export default function AgentCompanyNumbers({ period, refreshKey, onPick }: {
  /** This panel's own period (agent/PeriodPicker.tsx periodInput). */
  period: AgentPeriodInput;
  refreshKey: number;
  /** A number: the gtm_agent_people ids behind it and a short label ("고객사 A · 연결 요청"). */
  onPick: (ids: string[], label: string) => void;
}) {
  const numbers = useGtmAction<CompanyNumbersResult>();
  const { run } = numbers;
  // Test rows never count on the screen (Shaun 11/17).
  useEffect(() => { void run("agent.companyNumbers", { ...period, includeTest: false }); }, [run, period, refreshKey]);
  const data = numbers.result;
  return (
    <div>
      <ErrorNotice message={numbers.error} />
      {data ? (
        <div className="space-y-5">
          <Section title="회사 소싱" hint={SOURCING_HINTS.sourcing}>
            {data.sourcing.total.cells.found.n
              ? <SourcingTable numbers={data.sourcing} onPick={onPick} />
              : (
                <p className="text-[12px] text-neutral-muted">
                  이 기간에 찾은 채용 글이 없어요{data.sourcing.total.costUsd ? ` · 검색 비용 ${usd(data.sourcing.total.costUsd)}` : ""}
                </p>
              )}
          </Section>
          <Section title="하퍼 밖 회사" hint={HINTS.outside}>
            {data.outside.companies.length
              ? <OutsideTable table={data.outside} onPick={onPick} />
              : <p className="text-[12px] text-neutral-muted">이 기간에 나간 회사 메일이 없어요</p>}
          </Section>
          <Section title="하퍼 고객사" hint={HINTS.customers}>
            {data.customers.companies.length
              ? <CustomerTable table={data.customers} onPick={onPick} />
              : <p className="text-[12px] text-neutral-muted">이 기간에 고객사로 이어진 후보가 없어요</p>}
          </Section>
          {!data.available ? <p className="text-[12px] text-neutral-muted">아직 기록을 저장할 곳이 준비되지 않았어요(배포 전).</p> : null}
        </div>
      ) : numbers.loading ? <p className="text-[12px] text-neutral-muted">불러오는 중…</p> : null}
    </div>
  );
}
