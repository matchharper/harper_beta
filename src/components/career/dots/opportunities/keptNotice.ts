import { create } from "zustand";
import type { CareerHistoryOpportunity } from "../../types";

/** How long the notice stays before the save goes through on its own. */
export const DOTS_KEPT_NOTICE_MS = 6000;

type KeptNotice = {
  item: CareerHistoryOpportunity;
  /** Ends the wait the save is held in: true sends it, false takes it back. */
  settle: (commit: boolean) => void;
};

type KeptNoticeState = {
  notice: KeptNotice | null;
  /** Saved opportunities that left a list by sliding right (DotsListItem reads it when the item exits). */
  keptIds: ReadonlySet<string>;
  /** The blue dot on 진행 상황 in the rail: something moved there the person has not looked at yet. */
  progressMark: boolean;
};

export const useDotsKeptNotice = create<KeptNoticeState>(() => ({
  notice: null,
  keptIds: new Set(),
  progressMark: false,
}));

/**
 * Theme B's 저장 on a recommendation: the item slides out to the right, 진행 상황 in the rail gets a dot, and a
 * notice beside it says where the opportunity went, with 취소하기 and 이동하기. The save is held until the notice
 * ends (useCareerHistoryState's `beforeCommit`): taking it back sends nothing to the server and starts no reply.
 * The promise resolves true to send the save, false to take it back. A newer save ends the older notice first.
 */
export function holdKeptSave(item: CareerHistoryOpportunity): Promise<boolean> {
  useDotsKeptNotice.getState().notice?.settle(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (commit: boolean) => {
      if (settled) return;
      settled = true;
      useDotsKeptNotice.setState((state) => ({
        notice: state.notice?.item.id === item.id ? null : state.notice,
        progressMark: commit ? state.progressMark : false,
      }));
      resolve(commit);
    };
    useDotsKeptNotice.setState((state) => ({
      notice: { item, settle },
      keptIds: new Set(state.keptIds).add(item.id),
      progressMark: true,
    }));
  });
}

/** The person is looking at 진행 상황: the dot has done its job. */
export const clearProgressMark = () => {
  if (useDotsKeptNotice.getState().progressMark) useDotsKeptNotice.setState({ progressMark: false });
};

/** Whether this opportunity left its list because it was saved (it slides right instead of folding away). */
export const leftByKeeping = (opportunityId: string | undefined) =>
  Boolean(opportunityId && useDotsKeptNotice.getState().keptIds.has(opportunityId));
