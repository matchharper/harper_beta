"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import {
  readOneScreenMemberStatus,
  type OneScreenEarlierChoices,
} from "@/lib/officialJobs/oneScreenClient";
import { useAuthStore } from "@/store/useAuthStore";

/**
 * 회원 확인: 로그인한 계정이 가입을 마쳤는지, 1:1 공고면 이미 지원했는지, 가입을 마치지 않았다면 전에 고른 것.
 * 공고 페이지([slug].tsx)가 이 hook을 한 번 갖고, 카드(PC 카드·휴대폰 전체 화면)와 페이지의 다른 버튼이 같은 답을
 * 읽는다(12/10). 그래서 계정과 공고마다 한 번만 묻고, 휴대폰에서 공고의 버튼으로 카드 화면에 가도 다시 묻거나
 * 그동안 가입 폼을 보이지 않는다. 카드가 계정을 여는 일(openOneScreenAccount)도 여기서 계정마다 한 번으로 묶는다.
 */

/**
 * The signed-in account on this card: null while unknown (signed out, or still checking). A member finished signing
 * up; for a 1:1 posting `applied` says they already applied to its Role (12/8 design B4).
 */
export type OneScreenMember = {
  member: boolean;
  applied: { at: string | null } | null;
  roleId: string | null;
} | null;

type MemberRead = {
  userId: string;
  slug: string;
  status: NonNullable<OneScreenMember>;
  /** What an account that left signing up unfinished chose before (null for a member), kept on its sign-up. */
  earlier: OneScreenEarlierChoices | null;
  /** The check itself found a finished sign-up (not a later answer on the card): each card logs member_card for it. */
  checkedMember: boolean;
};

export function useOneScreenMember({
  slug,
  enabled,
}: {
  slug: string;
  /** False on a posting without the card: nothing is asked. */
  enabled: boolean;
}) {
  const user = useAuthStore((state) => state.user);
  const authLoading = useAuthStore((state) => state.loading);
  const persona = useAuthStore((state) => state.persona);
  const { fetchWithAuth } = useCareerApi();
  const [read, setRead] = useState<MemberRead | null>(null);
  const signedInId = enabled && !authLoading ? (user?.id ?? null) : null;
  // The account the card made a Harper account on this page (openOneScreenAccount), or a submit's own account step,
  // while it runs and after: once per account however many cards the page shows over time (the hidden PC card, then the
  // phone's ?onescreen=1 card), and never two bootstraps at once.
  const openedAccount = useRef<{ userId: string; opening: Promise<unknown> } | null>(null);

  // A signed-in account is checked once per posting: a member gets the member card, without the fields (12/8 design
  // B1, B3). A failed check reads as not a member, so the sign-up form stays usable.
  useEffect(() => {
    if (!signedInId) return;
    let cancelled = false;
    const notMember = { member: false, applied: null, roleId: null };
    void readOneScreenMemberStatus({ fetchWithAuth, slug })
      .then((status) => {
        if (cancelled) return;
        setRead({
          userId: signedInId,
          slug,
          status: status ? { member: status.member, applied: status.applied, roleId: status.roleId } : notMember,
          earlier: status?.earlier ?? null,
          checkedMember: status?.member === true,
        });
      })
      .catch(() => {
        if (!cancelled) setRead({ userId: signedInId, slug, status: notMember, earlier: null, checkedMember: false });
      });
    return () => {
      cancelled = true;
    };
  }, [fetchWithAuth, signedInId, slug]);

  // What the check answered, for the account and posting it checked: no account, or another one, reads as unknown.
  const current = signedInId && read?.userId === signedInId && read.slug === slug ? read : null;

  /** The card's own later answer (signed up already, applied, not a member after all) for the same account. */
  const setStatus = useCallback(
    (next: (current: OneScreenMember) => NonNullable<OneScreenMember>) => {
      if (!signedInId) return;
      setRead((previous) => {
        const own = previous?.userId === signedInId && previous.slug === slug ? previous : null;
        return {
          userId: signedInId,
          slug,
          status: next(own?.status ?? null),
          earlier: own?.earlier ?? null,
          checkedMember: own?.checkedMember ?? false,
        };
      });
    },
    [signedInId, slug]
  );

  /** Runs `open` once per account on this page; a later call for the same account does nothing. Never throws. */
  const openAccountOnce = useCallback((userId: string, open: () => Promise<unknown>) => {
    if (openedAccount.current?.userId === userId) return;
    openedAccount.current = { userId, opening: Promise.resolve().then(open).catch(() => null) };
  }, []);

  /**
   * A submit, which makes the account first too (submitOneScreenEntry): it starts once an opening still running on this
   * page is done, since two bootstraps at once could both count as the sign-up, and stands for the account's opening
   * while it runs, so a card mounted meanwhile does not start another beside it.
   */
  const afterAccountOpening = useCallback(async <T>(run: () => Promise<T>): Promise<T> => {
    await openedAccount.current?.opening;
    const running = run();
    const userId = useAuthStore.getState().user?.id;
    if (userId && openedAccount.current?.userId !== userId) {
      openedAccount.current = { userId, opening: running.catch(() => null) };
    }
    return running;
  }, []);

  return {
    /** Null while signed out or still checking. */
    status: current?.status ?? null,
    /** An unfinished sign-up's earlier choices (null for a member, or while unknown). */
    earlier: current?.earlier ?? null,
    checkedMember: current?.checkedMember ?? false,
    /** A signed-in account whose answer has not come yet: buttons wait for it instead of showing the wrong words. */
    checking: Boolean(signedInId) && !current,
    /**
     * Signed in for Career (a code or Google on the card, or any Career sign-in): the card may make this account a
     * Harper account before a submit. A company sign-in is not: /career/join's persona gate keeps it out too.
     */
    signedInForCareer: Boolean(signedInId) && persona === "talent",
    setStatus,
    openAccountOnce,
    afterAccountOpening,
  };
}

export type OneScreenMemberCheck = ReturnType<typeof useOneScreenMember>;
