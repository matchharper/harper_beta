import { NextRequest, NextResponse } from "next/server";
import {
  InternalApiError,
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import {
  OPS_METRIC_ANNOTATION_KINDS,
  TALENT_HEALTH_CHARTS,
  type OpsMetricAnnotation,
} from "@/lib/ops/talentHealth";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AnnotationRecord = {
  id: string;
  occurred_on: string;
  kind: string;
  title: string;
  scope: string;
  note: string | null;
  link: string | null;
  source: string;
  status: string;
  created_by_email: string | null;
  created_at: string;
};

const COLUMNS =
  "id, occurred_on, kind, title, scope, note, link, source, status, created_by_email, created_at";
const DASHBOARD = "talent";

// ops_metric_annotations is not in the generated Database types yet.
function table() {
  const admin = getTalentSupabaseAdmin() as unknown as {
    from: (name: string) => any;
  };
  return admin.from("ops_metric_annotations");
}

function toAnnotation(row: AnnotationRecord): OpsMetricAnnotation {
  return {
    createdAt: row.created_at,
    createdByEmail: row.created_by_email,
    id: row.id,
    kind: row.kind as OpsMetricAnnotation["kind"],
    link: row.link,
    note: row.note,
    occurredOn: row.occurred_on,
    scope: row.scope as OpsMetricAnnotation["scope"],
    source: row.source as OpsMetricAnnotation["source"],
    status: row.status === "needs_review" ? "needs_review" : "confirmed",
    title: row.title,
  };
}

function optionalText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The fields a person sets. Only the ones present in the body are returned, for PATCH. */
function readFields(body: Record<string, unknown>) {
  const fields: Record<string, string | null> = {};
  if ("occurredOn" in body) {
    if (typeof body.occurredOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.occurredOn)) {
      throw new InternalApiError(400, "날짜를 확인해 주세요.");
    }
    fields.occurred_on = body.occurredOn;
  }
  if ("kind" in body) {
    if (typeof body.kind !== "string" || !(body.kind in OPS_METRIC_ANNOTATION_KINDS)) {
      throw new InternalApiError(400, "종류를 확인해 주세요.");
    }
    fields.kind = body.kind;
  }
  if ("title" in body) {
    const title = optionalText(body.title);
    if (!title) throw new InternalApiError(400, "한 줄을 적어 주세요.");
    fields.title = title;
  }
  if ("scope" in body) {
    if (typeof body.scope !== "string" || !(body.scope in TALENT_HEALTH_CHARTS)) {
      throw new InternalApiError(400, "보이는 곳을 확인해 주세요.");
    }
    fields.scope = body.scope;
  }
  if ("note" in body) fields.note = optionalText(body.note);
  if ("link" in body) fields.link = optionalText(body.link);
  return fields;
}

async function readBody(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object") throw new InternalApiError(400, "요청 본문이 필요합니다.");
  return body as Record<string, unknown>;
}

function check(error: { message?: string } | null) {
  if (error) throw new Error(`메모를 저장하지 못했습니다: ${error.message ?? "unknown"}`);
}

export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const { data, error } = await table()
      .select(COLUMNS)
      .eq("dashboard", DASHBOARD)
      .is("deleted_at", null)
      .order("occurred_on", { ascending: false })
      .order("created_at", { ascending: false });
    check(error);
    return NextResponse.json({ annotations: (data as AnnotationRecord[]).map(toAnnotation) });
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load metric annotations");
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireInternalApiUser(req);
    const fields = readFields(await readBody(req));
    if (!fields.occurred_on || !fields.kind || !fields.title) {
      throw new InternalApiError(400, "날짜, 종류, 한 줄이 필요합니다.");
    }
    const { data, error } = await table()
      .insert({
        ...fields,
        created_by: user.id,
        created_by_email: user.email ?? null,
        dashboard: DASHBOARD,
        source: "manual",
        status: "confirmed",
      })
      .select(COLUMNS)
      .single();
    check(error);
    return NextResponse.json({ annotation: toAnnotation(data as AnnotationRecord) });
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to save metric annotation");
  }
}

/** Edit a note, or confirm one. A person editing a note that waited for review has checked it. */
export async function PATCH(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const body = await readBody(req);
    const id = optionalText(body.id);
    if (!id) throw new InternalApiError(400, "메모 id가 필요합니다.");
    const { data, error } = await table()
      .update({ ...readFields(body), status: "confirmed", updated_at: new Date().toISOString() })
      .eq("id", id)
      .is("deleted_at", null)
      .select(COLUMNS)
      .maybeSingle();
    check(error);
    if (!data) throw new InternalApiError(404, "메모를 찾지 못했습니다.");
    return NextResponse.json({ annotation: toAnnotation(data as AnnotationRecord) });
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to update metric annotation");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) throw new InternalApiError(400, "메모 id가 필요합니다.");
    const { error } = await table()
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", id)
      .is("deleted_at", null);
    check(error);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to delete metric annotation");
  }
}
