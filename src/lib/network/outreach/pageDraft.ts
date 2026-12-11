import { createClient } from "@supabase/supabase-js";
import { isThreadCode } from "./address";
import type { NetworkRequestDraft } from "@/lib/network/drafts";
import { readThreadDraft } from "./types";

/**
 * /network?d=<코드>가 Harper가 보낸 메일의 코드일 때 그 메일과 함께 써 둔 요청 초안과 메일을 받은 주소를 읽는다. 페이지(src/pages/network.tsx)의
 * getServerSideProps에서만 부른다. Pages Router가 "server-only" 표시를 받지 않아 저장소 모듈(store.server.ts)을 쓰지
 * 않고 초안 한 칸만 직접 읽는다. 못 읽으면(코드가 다름, 테이블이 아직 없음) 초안 없이 페이지가 열린다.
 */
export async function threadDraftByCode(code: unknown): Promise<NetworkRequestDraft | null> {
  if (!isThreadCode(code)) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await admin.from("network_threads").select("draft, email").eq("code", code).maybeSingle();
    if (error) throw error;
    const row = data as { draft?: unknown; email?: unknown } | null;
    const draft = readThreadDraft(row?.draft);
    // 메일을 받은 주소로 '보내는 사람' 칸을 채운다. 링크는 그 주소로 간 메일에만 있다.
    return draft && typeof row?.email === "string" ? { ...draft, email: row.email } : draft;
  } catch (error) {
    console.error("[network] draft read failed", error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error));
    return null;
  }
}
