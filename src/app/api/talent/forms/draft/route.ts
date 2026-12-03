import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { readCareerForm } from "@/lib/career/forms/server";
import { writeCareerFormDraft } from "@/lib/career/forms/drafts";

const input = z.object({
  conversationId: z.string().uuid(),
  formId: z.number().int().positive(),
  revision: z.number().int().positive(),
  values: z.record(z.string(), z.unknown()),
});

/**
 * Saves what the person has typed into an open form, as they type (forms/drafts.ts). Not an answer: the form's own
 * submit sends that. A revision that is no longer the form's newest is refused, so its answers never land on another.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const scope = { admin: getTalentSupabaseAdmin(), userId: user.id, conversationId: parsed.data.conversationId };
  try {
    const { form } = await readCareerForm({ ...scope, formId: parsed.data.formId });
    if (form.state !== "open" || form.revision !== parsed.data.revision)
      return NextResponse.json({ saved: false, state: form.state, revision: form.revision }, { status: 409 });
    await writeCareerFormDraft(scope, form, parsed.data.values);
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error("[CareerForms] draft not saved", error);
    return NextResponse.json({ saved: false }, { status: 500 });
  }
}
