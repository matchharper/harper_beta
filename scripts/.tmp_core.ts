import "@/lib/llm/registerMarkdownText";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { readWorkspaceCore, renderWorkspaceCore } from "@/lib/career/workspace/core";
async function main() {
  const admin = getTalentSupabaseAdmin();
  const scope: any = { admin, userId: "111fe5c4-8f66-4392-9a27-e81fb8dfa7dd", conversationId: "98efb5b7-112b-4071-9d74-da0cbbdd0728", locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] } };
  const a = renderWorkspaceCore(await readWorkspaceCore(scope, {}));
  const b = renderWorkspaceCore(await readWorkspaceCore(scope, {}));
  require("fs").writeFileSync(process.argv[2] + "/core_a.txt", a); require("fs").writeFileSync(process.argv[2] + "/core_b.txt", b);
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
