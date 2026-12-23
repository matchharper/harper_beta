"use client";

import { useRouter } from "next/router";
import { useEffect, useMemo, useRef, useState } from "react";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { HarperFace } from "@/components/career/face/HarperFace";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCareerConnections, useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useCareerT } from "@/i18n/useCareerT";
import type { ScreenCategory, ScreenFill } from "@/lib/connections/screens";
import { DotsPillTabs } from "../dots/CareerDotsControls";
import { CareerPanelTabs } from "../dots/CareerDotsPanelChrome";
import { DotsIconButton } from "../dots/DotsIcon";
import { dotsText } from "../dots/DotsText";
import { useCareerHistoryContext } from "../CareerSidebarContext";
import type { CareerHistoryOpportunity } from "../types";
import { RequestCard } from "./ConnectionOpportunities";
import { ConnButton, ConnNote } from "./parts";

/**
 * What 기회 is divided into (src/lib/connections/categories.ts). The person names a category and writes what should
 * come into it; Harper does the same in conversation. The first place, 전체, holds everything, in a category or not.
 */

/** A row of the list that is not a recommendation: another person's request. */
export type OtherRow = {
  key: string;
  at: string;
  /** Someone waits for this answer: above everything else. */
  first: boolean;
  node: React.ReactNode;
};

const refOf = (item: Pick<CareerHistoryOpportunity, "targetKind" | "roleId">) =>
  `${item.targetKind === "company" ? "company" : "role"}:${item.roleId}`;

/**
 * The place of 기회 in view and what is in it. `null` for a person without connections, whose page is one list.
 * `category=<name>` in the address is the category in view, so a link, back and a refresh all keep it.
 */
export function useOpportunityCategories() {
  const router = useRouter();
  const phone = useIsMobile();
  const { data } = useCareerConnections();
  const { onRefreshHistoryOpportunities } = useCareerHistoryContext();
  const action = useConnectionAction();
  const wanted = typeof router.query.category === "string" ? router.query.category : null;
  const category = data?.categories.find(item => item.name === wanted) ?? null;

  // What Harper adds appears in the list: a thing newly in a category, or the end of a fill, reads the list again.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const marks = [
      `page ${data.page.lastFill?.at ?? ""}`,
      ...data.categories.flatMap(item => [`${item.name} ${item.lastFill?.at ?? ""}`, ...item.items.map(({ ref }) => ref)]),
    ];
    const before = seen.current;
    seen.current = new Set([...(before ?? []), ...marks]);
    if (before && marks.some(mark => !before.has(mark))) void onRefreshHistoryOpportunities();
  }, [data, onRefreshHistoryOpportunities]);

  // The person looked at it: a category nobody opens for weeks is not filled by itself.
  const opened = category?.name;
  const { mutate } = action;
  useEffect(() => {
    if (opened) mutate({ action: "open_category", name: opened });
  }, [opened, mutate]);

  const rows = useMemo<OtherRow[]>(() => {
    if (!data) return [];
    const why = new Map(data.categories.flatMap(item => item.items.flatMap(({ ref, why: said }) => (said ? [[ref, said] as const] : []))));
    const here = category ? new Set(category.items.map(item => item.ref)) : null;
    const inView = (folder: "asks" | "open", name: string) => !here || here.has(`${folder}/${name}.md`);
    return [
      ...data.asks.filter(ask => ask.stage === "waiting_for_them" && (inView("asks", ask.name) || inView("open", ask.name))).map(ask => ({
        key: `ask:${ask.name}`, at: ask.at, first: true,
        node: <RequestCard ask={ask} why={why.get(`asks/${ask.name}.md`)} phone={phone} />,
      })),
      ...data.open.filter(open => inView("open", open.name)).map(open => ({
        key: `open:${open.name}`, at: open.at, first: false,
        node: <RequestCard open={open} why={why.get(`open/${open.name}.md`) || open.why} phone={phone} />,
      })),
    ];
  }, [data, category, phone]);

  if (!data) return null;
  const refs = category ? new Set(category.items.map(item => item.ref)) : null;
  return {
    categories: data.categories,
    category,
    fill: (category ?? data.page) as ScreenFill,
    rows,
    /** Of the recommendations that wait for an answer, the ones in view. */
    inView: (items: readonly CareerHistoryOpportunity[]) => (refs ? items.filter(item => refs.has(refOf(item))) : [...items]),
    /** How many recommendations this place has; null where the list itself knows (전체). */
    count: refs ? [...refs].filter(ref => !ref.includes("/")).length : null,
    select: (name: string | null) => {
      const { category: _, ...query } = router.query;
      void router.replace({ pathname: router.pathname, query: name ? { ...query, category: name } : query }, undefined, { shallow: true, scroll: false });
    },
    more: () => mutate({ action: "more", name: category?.name ?? null }),
    asking: action.isPending && action.variables?.action === "more",
  };
}
export type OpportunityCategories = NonNullable<ReturnType<typeof useOpportunityCategories>>;

const EVERYTHING = "";

const lookingNow = (of: OpportunityCategories, searching: boolean) => of.fill.filling || of.asking || searching;

/** `searching`: Harper is looking for them anyway. */
export function MoreButton({ of, searching }: { of: OpportunityCategories; searching: boolean }) {
  const t = useCareerT();
  return (
    <ConnButton disabled={lookingNow(of, searching)} onClick={of.more}>
      {t("career.connections.categories.more", "더보기")}
    </ConnButton>
  );
}

/**
 * The categories' names and what adds one, in the panel bar (on a phone, one line above the list). 더보기 and the
 * category's own instructions are the page's tools at the bar's right (CareerDotsOpportunityTabs).
 */
export function CategoryBar({ of }: { of: OpportunityCategories }) {
  const t = useCareerT();
  const [making, setMaking] = useState(false);
  return (
    <>
      <CareerPanelTabs>
        <div className="flex min-w-0 items-center gap-1 max-md:pb-3">
          <DotsPillTabs
            className="min-w-0"
            label={t("career.connections.categories.label", "기회 카테고리")}
            value={of.category?.name ?? EVERYTHING}
            onChange={name => of.select(name || null)}
            items={[
              { value: EVERYTHING, label: t("career.connections.categories.all", "전체") },
              ...of.categories.map(category => ({ value: category.name, label: category.title })),
            ]}
          />
          <DotsIconButton icon={PlusSign} label={t("career.connections.categories.make", "카테고리 만들기")} onClick={() => setMaking(true)} />
        </div>
      </CareerPanelTabs>
      {making ? <CategoryWindow onClose={() => setMaking(false)} onMade={of.select} /> : null}
    </>
  );
}

/** Under that line, where new things come in: that Harper is looking, or that there is nothing more for now. */
export function FillLine({ of, searching }: { of: OpportunityCategories; searching: boolean }) {
  const t = useCareerT();
  if (lookingNow(of, searching)) {
    return (
      <p className={dotsText("description", "flex items-center gap-2 pt-1 pb-3")} role="status">
        <HarperFace state="browsing" size={20} compact />
        {t("career.connections.categories.filling", "Harper가 찾고 있어요")}
      </p>
    );
  }
  const ended = of.fill.lastFill;
  if (!ended || ended.added) return null;
  return (
    <p className={dotsText("description", "pt-1 pb-3 break-keep")} role="status">
      {ended.added === 0
        ? t("career.connections.categories.nothing_more", "지금은 더 보여 드릴 만한 것이 없어요")
        : t("career.connections.categories.fill_failed", "이번에는 찾아보지 못했어요. 더보기를 다시 눌러 주세요.")}
    </p>
  );
}

/**
 * The window that makes a category or edits one: its name and one box of ordinary words, as Muse's 피드 지침. What is
 * written there is what Harper reads when it fills the category.
 */
export function CategoryWindow({ category, onClose, onMade }: {
  category?: ScreenCategory;
  onClose: () => void;
  /** Goes to the category just made; to 전체 (null) from one just removed. */
  onMade: (name: string | null) => void;
}) {
  const t = useCareerT();
  const action = useConnectionAction();
  const [title, setTitle] = useState(category?.title ?? "");
  const [text, setText] = useState(category?.text ?? "");
  const [removing, setRemoving] = useState(false);
  const save = () => {
    if (!title.trim() || action.isPending) return;
    if (category) {
      action.mutate({ action: "edit_category", name: category.name, title, text, revision: category.revision }, { onSuccess: onClose });
      return;
    }
    action.mutate({ action: "make_category", title, text }, {
      onSuccess: made => {
        onClose();
        if (typeof made.name === "string") onMade(made.name);
      },
    });
  };
  const remove = () => {
    if (!category) return;
    action.mutate({ action: "remove_category", name: category.name }, { onSuccess: () => { onClose(); onMade(null); } });
  };
  return (
    <TalentCareerModal
      open
      onClose={onClose}
      mobileBottomSheet
      panelClassName="sm:max-w-[520px]"
      bodyClassName="px-4 pb-1 sm:px-5"
      title={category ? t("career.connections.categories.edit_title", "카테고리 지침") : t("career.connections.categories.make", "카테고리 만들기")}
      description={category
        ? t("career.connections.categories.edit_note", "Harper가 이 글을 보고 골라 넣어요. 고치면 다음에 채울 때부터 적용돼요.")
        : t("career.connections.categories.make_note", "어떤 것이 오면 좋을지 평소 말투로 적어 주세요. Harper가 바로 찾아 넣어요.")}
      footer={
        <div className="flex items-center gap-2">
          {category ? (
            <ConnButton tone="quiet" pending={action.isPending} onClick={() => (removing ? remove() : setRemoving(true))}>
              {removing ? t("career.connections.categories.remove_confirm", "이 카테고리 지우기") : t("career.connections.delete", "삭제")}
            </ConnButton>
          ) : null}
          <span className="ml-auto" />
          <ConnButton tone="quiet" onClick={onClose}>{t("career.connections.cancel", "취소")}</ConnButton>
          <ConnButton tone="primary" pending={action.isPending} disabled={!title.trim()} onClick={save}>
            {category ? t("career.connections.save", "저장") : t("career.connections.rooms.create", "만들기")}
          </ConnButton>
        </div>
      }
    >
      <form className="flex flex-col gap-3" onSubmit={event => { event.preventDefault(); save(); }}>
        <Input
          autoFocus={!category}
          value={title}
          maxLength={40}
          aria-label={t("career.connections.categories.name", "카테고리 이름")}
          placeholder={t("career.connections.categories.name_placeholder", "예: 주말에 하는 일")}
          onChange={event => setTitle(event.target.value)}
        />
        <Textarea
          value={text}
          rows={6}
          aria-label={t("career.connections.categories.text", "여기에 오면 좋은 것")}
          placeholder={t("career.connections.categories.text_placeholder", "예: 토요일이나 일요일 오전에 원격으로 할 수 있는 짧은 유급 일. 데이터 분석이나 대시보드 쪽이면 좋겠어.")}
          onChange={event => setText(event.target.value)}
        />
        {removing ? <ConnNote className="mt-0">{t("career.connections.categories.remove_note", "지워도 이미 온 것은 전체에 남아요.")}</ConnNote> : null}
        {action.isError ? (
          <ConnNote className="mt-0 text-critical">
            {t("career.connections.categories.save_failed", "저장하지 못했어요. 그사이 Harper가 고쳤을 수 있어요. 닫고 다시 열어 주세요.")}
          </ConnNote>
        ) : null}
      </form>
    </TalentCareerModal>
  );
}
