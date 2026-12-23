"use client";

import type { ReactNode } from "react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { useCareerT } from "@/i18n/useCareerT";
import { DotsButton } from "../dots/CareerDotsControls";
import { dotsText } from "../dots/DotsText";
import { CONN_MODAL_BODY } from "./parts";

/** A question before something that cannot be taken back with one press. */
export function ConnConfirm({ open, title, body, confirm, pending, onConfirm, onClose }: {
  open: boolean;
  title: string;
  body?: ReactNode;
  /** The button that goes ahead; without it the window only says something. */
  confirm?: string;
  pending?: boolean;
  onConfirm?: () => void;
  onClose: () => void;
}) {
  const t = useCareerT();
  return (
    <TalentCareerModal
      open={open}
      onClose={onClose}
      title={title}
      panelClassName="sm:max-w-[440px]"
      bodyClassName={CONN_MODAL_BODY}
      footer={
        <div className="flex w-full justify-end gap-2">
          <DotsButton onClick={onClose}>{confirm ? t("career.connections.cancel", "취소") : t("career.connections.ok", "확인")}</DotsButton>
          {confirm ? <DotsButton variant="primary" disabled={pending} onClick={onConfirm}>{confirm}</DotsButton> : null}
        </div>
      }
    >
      {body ? <div className={dotsText("body", "break-keep")}>{body}</div> : null}
    </TalentCareerModal>
  );
}
