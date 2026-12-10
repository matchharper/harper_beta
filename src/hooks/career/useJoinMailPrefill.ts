import { useEffect, useRef } from "react";
import type { FetchWithAuth } from "@/hooks/career/useCareerApi";
import { readPendingGtmInvite } from "@/hooks/career/useGtmInviteClaim";

export type JoinMailPrefill = { linkedinUrl: string | null; name: string | null };

/** The résumé they attached to a reply to Ashley, as a file the 자료 step uploads like one they picked; null when none. */
export async function readJoinMailResume(fetchWithAuth: FetchWithAuth, mailId: string): Promise<File | null> {
  const response = await fetchWithAuth(`/api/gtm/invite-resume?m=${encodeURIComponent(mailId)}`).catch(() => null);
  if (!response || response.status !== 200) return null;
  const blob = await response.blob().catch(() => null);
  if (!blob?.size) return null;
  let name = "resume.pdf";
  try {
    name = decodeURIComponent(response.headers.get("X-File-Name") ?? "") || name;
  } catch {
    // A broken header: the default name.
  }
  return new File([blob], name, { type: blob.type || "application/octet-stream" });
}

/**
 * /career/join from a Harper candidate mail: what Ashley already has for the person (their name, the LinkedIn
 * profile Harper found them by or they sent in a reply, a résumé they attached to a reply) starts the 이름 and 자료
 * steps, as /career/onboarding's 프로필 연결 did (Shaun 12/9: what they gave by mail is used when they join; 12/10: the
 * name and the attached résumé too). Read once, when they are signed in (the server gives it only to the signed-in
 * account that took the mail's link). The résumé is read in the background and comes through `onResume`. Without the
 * mail in the address (they came back by /career or a reminder's link), the mail this browser kept from its link is used.
 */
export function useJoinMailPrefill(args: {
  mailId: string;
  /** Signed in and at a step that uses it (이름 or 자료). */
  enabled: boolean;
  fetchWithAuth: FetchWithAuth;
  onPrefill: (prefill: JoinMailPrefill) => void;
  onResume?: (file: File) => void;
}) {
  const { mailId, enabled, fetchWithAuth } = args;
  const latest = useRef(args.onPrefill);
  const latestResume = useRef(args.onResume);
  useEffect(() => {
    latest.current = args.onPrefill;
    latestResume.current = args.onResume;
  });
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    const id = mailId || (enabled ? readPendingGtmInvite() ?? "" : "");
    if (!enabled || !id || readFor.current === id) return;
    readFor.current = id;
    void fetchWithAuth(`/api/gtm/invite-prefill?m=${encodeURIComponent(id)}`)
      .then((response) => (response.ok ? (response.json() as Promise<Partial<JoinMailPrefill>>) : null))
      .catch(() => null)
      .then((payload) => {
        if (!payload) return;
        const linkedinUrl = typeof payload.linkedinUrl === "string" && payload.linkedinUrl.trim() ? payload.linkedinUrl.trim() : null;
        const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : null;
        if (linkedinUrl || name) latest.current({ linkedinUrl, name });
      });
    void readJoinMailResume(fetchWithAuth, id).then((file) => {
      if (file) latestResume.current?.(file);
    });
  }, [enabled, fetchWithAuth, mailId]);
}
