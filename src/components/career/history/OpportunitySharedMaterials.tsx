import Link from "next/link";
import { useRef, useState } from "react";
import { FileText, Plus, UserRound } from "lucide-react";
import { useCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import { useCareerProfileContext } from "@/components/career/CareerSidebarContext";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import type { CareerHistoryOpportunity } from "@/components/career/types";
import { MuteButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useTalentSharedRoles } from "@/hooks/career/useTalentSharedRoles";
import { useMessages } from "@/i18n/useMessage";
import { useCareerT } from "@/i18n/useCareerT";
import { formatCareerDate } from "@/lib/career/dateFormat";
import { getCareerDocumentHref } from "@/lib/career/documentLinks";

const rowClass = "flex min-h-11 items-center gap-3 py-2.5 text-sm";

/** What this Role's company holds of the person now, and a way to hand Harper more to send. */
export default function OpportunitySharedMaterials({
  item,
  onOpenChat,
}: {
  item: CareerHistoryOpportunity;
  onOpenChat?: () => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { data } = useTalentSharedRoles({ roleId: item.roleId }, item.isInternal);
  const [adding, setAdding] = useState(false);
  const shared = data?.[0];
  if (!shared) return null;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">
          {t("career.history.shared_materials.title", "전달한 자료")}
        </h2>
        <MuteButton size="sm" variant="transparent" onClick={() => setAdding(true)}>
          <Plus aria-hidden className="size-4" />
          {t("career.history.shared_materials.add", "자료 추가")}
        </MuteButton>
      </div>
      <div className="divide-y divide-stroke-subtle rounded-xl border border-stroke-subtle bg-bg-floating px-4">
        <div className={rowClass}>
          <UserRound aria-hidden className="size-4 shrink-0 text-neutral-muted" />
          <span className="min-w-0 flex-1">
            {t("career.history.shared_materials.profile", "프로필")}
          </span>
          {shared.profileSnapshot ? (
            <span className="text-xs text-neutral-muted">
              {t("career.history.shared_materials.profile_as_of", "{date} 기준", {
                values: { date: formatCareerDate(shared.sharedAt, locale) },
              })}
            </span>
          ) : null}
        </div>
        {shared.documents.map((document) => (
          <Link
            key={document.id}
            href={getCareerDocumentHref(document.id)}
            className={`${rowClass} hover:text-action`}
          >
            <FileText aria-hidden className="size-4 shrink-0 text-neutral-muted" />
            <span className="min-w-0 flex-1 truncate">{document.file_name}</span>
          </Link>
        ))}
        {shared.legacyResumeFileName ? (
          <div className={rowClass}>
            <FileText aria-hidden className="size-4 shrink-0 text-neutral-muted" />
            <span className="min-w-0 flex-1 truncate">{shared.legacyResumeFileName}</span>
          </div>
        ) : null}
      </div>
      <AddSharedMaterialModal
        open={adding}
        item={item}
        sharedIds={shared.documents.map((document) => document.id)}
        onClose={() => setAdding(false)}
        onOpenChat={onOpenChat}
      />
    </section>
  );
}

function AddSharedMaterialModal({
  open,
  item,
  sharedIds,
  onClose,
  onOpenChat,
}: {
  open: boolean;
  item: CareerHistoryOpportunity;
  sharedIds: string[];
  onClose: () => void;
  onOpenChat?: () => void;
}) {
  const t = useCareerT();
  const { talentDocuments } = useCareerProfileContext();
  const { onSendChatMessage } = useCareerChatPanelContext();
  const [selected, setSelected] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const candidates = talentDocuments.filter(
    (document) =>
      document.kind !== "call_note" &&
      document.originType !== "gmail_career_history" &&
      !sharedIds.includes(document.id)
  );
  const opportunity = { roleId: item.roleId, label: `${item.companyName} · ${item.title}` };

  // Harper sends them with its usual tools; the message names the exact documents.
  const send = (files?: File[]) => {
    const picked = candidates.filter((document) => selected.includes(document.id));
    void onSendChatMessage({
      text: [
        t("career.history.shared_materials.add_message", "{opportunity}에 이 자료도 전달해 줘.", {
          values: { opportunity: opportunity.label },
        }),
        ...picked.map((document) => `[${document.fileName}](documentId:${document.id})`),
      ].join("\n"),
      files,
      opportunityMentions: [opportunity],
      viewedRoleId: item.roleId,
    });
    setSelected([]);
    onClose();
    onOpenChat?.();
  };

  return (
    <TalentCareerModal
      open={open}
      onClose={onClose}
      title={t("career.history.shared_materials.add_title", "{company}에 전달할 자료", {
        values: { company: item.companyName },
      })}
      panelClassName="max-w-[480px]"
      bodyClassName="px-5 py-5"
      footer={
        <div className="flex items-center justify-between gap-2">
          <MuteButton variant="transparent" onClick={() => fileInput.current?.click()}>
            {t("career.history.shared_materials.upload", "새 파일 올리기")}
          </MuteButton>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept=".pdf,.docx,.txt,.md"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) send([file]);
            }}
          />
          <MuteButton variant="primary" disabled={!selected.length} onClick={() => send()}>
            {t("career.history.shared_materials.send", "Harper에게 요청")}
          </MuteButton>
        </div>
      }
    >
      {candidates.length ? (
        <div className="space-y-3">
          {candidates.map((document) => (
            <Checkbox
              key={document.id}
              size="medium"
              label={document.fileName}
              checked={selected.includes(document.id)}
              onChange={(event) =>
                setSelected((current) =>
                  event.target.checked
                    ? [...current, document.id]
                    : current.filter((id) => id !== document.id)
                )
              }
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-neutral-muted">
          {t("career.history.shared_materials.empty", "더 전달할 수 있는 문서가 없어요.")}
        </p>
      )}
    </TalentCareerModal>
  );
}
