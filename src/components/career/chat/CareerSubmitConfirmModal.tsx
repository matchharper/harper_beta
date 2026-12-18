import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";

/**
 * Asked once more when approving a form submits applications (forms/formGuard approvalSubmitsApplication): the words
 * are fixed here, not Harper's, and name the postings it goes to (2026-12-18, an approval read as a review was submitted).
 */
export function CareerSubmitConfirmModal({ roles, onCancel, onConfirm }: {
  roles: string[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useCareerT();
  return <TalentCareerModal
    open
    onClose={onCancel}
    title={t("career.forms.submit_confirm.title", "지원서를 제출할까요?")}
    panelClassName="max-w-[440px]"
    headerClassName="px-5 py-5 pr-14 sm:px-6"
    bodyClassName="px-5 pb-5 sm:px-6"
    footer={<div className="flex justify-end gap-2">
      <MuteButton onClick={onCancel}>{t("career.forms.submit_confirm.cancel", "아직 안 할래요")}</MuteButton>
      <MuteButton variant="dark" className="bg-black text-white" onClick={onConfirm}>
        {t("career.forms.submit_confirm.submit", "제출하기")}
      </MuteButton>
    </div>}
  >
    <div className="space-y-3 text-sm leading-6">
      <p>{roles.length
        ? t("career.forms.submit_confirm.body_roles", "제출하면 아래 공고에 지원서가 바로 접수돼요.")
        : t("career.forms.submit_confirm.body", "제출하면 지원서가 회사에 바로 접수돼요.")}</p>
      {roles.length ? <ul className="list-disc space-y-1 pl-5 font-medium">
        {roles.map(role => <li key={role}>{role}</li>)}
      </ul> : null}
      <p className="text-neutral-muted">{t("career.forms.submit_confirm.note", "회사에 접수된 뒤에는 Harper가 대신 취소할 수 없어요.")}</p>
    </div>
  </TalentCareerModal>;
}
