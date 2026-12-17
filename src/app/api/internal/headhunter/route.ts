import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireInternalApiUser, toInternalApiErrorResponse } from "@/lib/internalApi";
import {
  acceptProposal, bindSlackChannel, discardHeldMessage, dismissFailedEvents, dismissProposal, headhunterDesk, headhunterOverview,
  openTeamSearch, playbookFiles, releaseHeldMessage, retryFailedEvents, teamMessageToDesk, unboundSlackChannels,
} from "@/lib/headhunter/ops.server";
import { localWorlds, watchFileHistory, watchScores, watchSnapshot, watchWake, worldQuery } from "@/lib/headhunter/watch.server";

export const runtime = "nodejs";

const desk = z.string().regex(/^(searches|people)\/[a-z0-9][a-z0-9-]*$/);
const ids = z.array(z.string().min(1)).min(1).max(200);

type Handler = (data: unknown, by: string) => Promise<unknown>;

/** 팀 화면(/ops/headhunter)의 읽기와 조작. 무엇을 하는지는 lib/headhunter/ops.server.ts에 있다. */
// 점검 화면은 실제 건 대신 개발 중인 가상 세계나 시험 저장소를 읽을 수 있다(개발 서버에서만).
const source = async (data: unknown) => {
  const world = z.object({ world: z.string().regex(/^[\w-]+$/).optional() }).passthrough().parse(data ?? {}).world;
  return world ? worldQuery(world) : undefined;
};

const handlers: Record<string, Handler> = {
  watch: async (data) => ({ ...(await watchSnapshot(await source(data))), worlds: localWorlds() }),
  watchWake: async (data) => ({ wake: await watchWake(await source(data), z.object({ id: z.string().min(1) }).passthrough().parse(data).id) }),
  watchFile: async (data) => ({ history: await watchFileHistory(await source(data), z.object({ path: z.string().min(1).max(500) }).passthrough().parse(data).path) }),
  watchScores: async (data) => ({ placings: await watchScores(await source(data), z.object({ search: z.string().min(1).max(200) }).passthrough().parse(data).search) }),
  overview: async () => {
    const [overview, playbook, unbound] = await Promise.all([headhunterOverview(), playbookFiles(), unboundSlackChannels()]);
    return { ...overview, playbook, unbound };
  },
  desk: async (data) => ({ desk: await headhunterDesk(z.object({ desk }).parse(data).desk) }),
  release: async (data, by) => {
    const input = z.object({ id: z.string(), text: z.string().max(20_000).optional(), subject: z.string().max(300).optional() }).parse(data);
    return { ok: await releaseHeldMessage(input.id, by, input) };
  },
  discard: async (data, by) => {
    const input = z.object({ id: z.string(), reason: z.string().max(2000).default("") }).parse(data);
    return { ok: await discardHeldMessage(input.id, by, input.reason.trim()) };
  },
  tell: async (data, by) => {
    const input = z.object({ desk: desk.or(z.literal("harper/review")), text: z.string().trim().min(1).max(20_000) }).parse(data);
    return { id: await teamMessageToDesk(input.desk, input.text, by) };
  },
  retry: async (data) => ({ count: await retryFailedEvents(z.object({ ids }).parse(data).ids) }),
  dismiss: async (data) => ({ count: await dismissFailedEvents(z.object({ ids }).parse(data).ids) }),
  bindSlack: async (data, by) => {
    const input = z.object({ channelId: z.string().min(1), searchId: z.string().min(1) }).parse(data);
    return { ok: await bindSlackChannel(input.channelId, input.searchId, by) };
  },
  openSearch: async (data, by) => {
    const input = z
      .object({
        company: z.string().trim().min(1).max(200),
        contacts: z.array(z.object({ name: z.string().trim().max(120), email: z.string().trim().toLowerCase().email() })).max(10),
        note: z.string().trim().min(1).max(20_000),
      })
      .parse(data);
    return { desk: await openTeamSearch({ ...input, by }) };
  },
  acceptProposal: async (data) => {
    const input = z.object({ proposal: z.string(), target: z.string(), body: z.string().min(1).max(60_000) }).parse(data);
    await acceptProposal(input.proposal, input.target, input.body);
    return { ok: true };
  },
  dismissProposal: async (data) => {
    await dismissProposal(z.object({ proposal: z.string() }).parse(data).proposal);
    return { ok: true };
  },
};

export async function POST(request: NextRequest) {
  try {
    const user = await requireInternalApiUser(request);
    const body = (await request.json().catch(() => null)) as { action?: unknown; data?: unknown } | null;
    const handler = typeof body?.action === "string" ? handlers[body.action] : undefined;
    if (!handler) return NextResponse.json({ error: "알 수 없는 action이에요." }, { status: 400 });
    const result = await handler(body?.data ?? {}, user.email ?? user.id);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const where = issue ? ` (${issue.path.join(".") || "입력"}: ${issue.message})` : "";
      return NextResponse.json({ error: `입력값을 확인해 주세요${where}.` }, { status: 400 });
    }
    console.error("[internal/headhunter]", error);
    if (!(error instanceof Error) && error && typeof error === "object" && "message" in error) {
      return NextResponse.json({ error: `요청을 처리하지 못했어요: ${String(error.message).slice(0, 300)}` }, { status: 500 });
    }
    return toInternalApiErrorResponse(error, "요청을 처리하지 못했어요.");
  }
}
