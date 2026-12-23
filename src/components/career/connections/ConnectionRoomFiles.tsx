"use client";

import { useMemo, useState } from "react";
import { Delete02 } from "@/components/animate-ui/icons/hugeicons/delete-02";
import { Notebook } from "@/components/animate-ui/icons/hugeicons/notebook";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { HarperFace } from "@/components/career/face/HarperFace";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { ActionDropdown, ActionDropdownItem } from "@/components/ui/action-dropdown";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCareerRoom, useConnectionAction } from "@/hooks/career/useCareerConnections";
import type { CareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenRoomDetail } from "@/lib/connections/screens";
import { cn } from "@/lib/utils";
import { CareerDotsDocument } from "../documents/CareerDotsDocument";
import { DocumentBack } from "../documents/DocumentBack";
import { SaveConflict } from "../documents/documentEditing";
import { useDocumentText } from "../documents/documentText";
import { DotsButton } from "../dots/CareerDotsControls";
import { DotsIcon } from "../dots/DotsIcon";
import {
  LIBRARY, LIBRARY_CARD, LIBRARY_TONE, LibraryCard, LibraryItems, LibraryMenuTrigger, LibraryPage, LibraryTextPreview,
  libraryDate, useLibraryControls,
} from "../dots/DotsLibrary";
import { DotsEmpty } from "../dots/opportunities/DotsFeed";
import { ConnConfirm } from "./ConnConfirm";
import { useRoomNavigation } from "./RoomRail";
import { CONN_MODAL_BODY, ConnNote } from "./parts";

/**
 * A room's 자료: the texts Harper reads when it works here. The page, its tools and its cards are the person's own
 * library's (dots/DotsLibrary), and a file opens on the document page (documents/CareerDotsDocument), where a member
 * who may write edits it in place.
 */

type RoomFile = ScreenRoomDetail["files"][number];

const titleOf = (file: Pick<RoomFile, "name">) => file.name.replace(/\.md$/i, "");

/** A room's file as the document page reads one: plain text, with no PDF of its own. */
const asDocument = (room: string, file: RoomFile): CareerDocumentContent => ({
  documentId: `${room}/${file.name}`,
  fileName: titleOf(file),
  kind: "document",
  content: file.body,
  revision: file.revision,
  updatedAt: file.updatedAt,
});

function NewFile({ room, onClose }: { room: string; onClose: () => void }) {
  const t = useCareerT();
  const action = useConnectionAction();
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const ready = Boolean(name.trim() && body.trim()) && !action.isPending;
  const save = () => {
    if (ready) action.mutate({ action: "write_file", room, name, body }, { onSuccess: onClose });
  };
  return (
    <TalentCareerModal
      open
      onClose={onClose}
      mobileBottomSheet
      title={t("career.connections.room.file_add", "자료 추가")}
      panelClassName="sm:max-w-[520px]"
      bodyClassName={CONN_MODAL_BODY}
      footer={
        <div className="flex w-full justify-end gap-2">
          <DotsButton onClick={onClose}>{t("career.connections.cancel", "취소")}</DotsButton>
          <DotsButton variant="primary" disabled={!ready} onClick={save}>{t("career.connections.save", "저장")}</DotsButton>
        </div>
      }
    >
      <form className="flex flex-col gap-3" onSubmit={event => { event.preventDefault(); save(); }}>
        <Input
          autoFocus
          value={name}
          maxLength={60}
          aria-label={t("career.connections.room.file_name", "자료 이름")}
          placeholder={t("career.connections.room.file_name_placeholder", "예: 우리 팀이 하는 일")}
          onChange={event => setName(event.target.value)}
        />
        <Textarea
          value={body}
          rows={10}
          aria-label={t("career.connections.room.file_body", "자료 내용")}
          placeholder={t("career.connections.room.file_body_placeholder", "Harper가 이 방에서 일할 때 읽을 내용을 적어 주세요. 회사 소개, 팀이 일하는 방식, 뽑을 때 보는 것처럼요.")}
          onChange={event => setBody(event.target.value)}
        />
        {action.isError ? (
          <ConnNote className="mt-0 text-critical">
            {t("career.connections.room.file_add_failed", "저장하지 못했어요. 같은 이름의 자료가 이미 있는지 확인해 주세요.")}
          </ConnNote>
        ) : null}
      </form>
    </TalentCareerModal>
  );
}

function OpenFile({ room, name, onBack }: { room: ScreenRoomDetail; name: string; onBack: () => void }) {
  const { refetch } = useCareerRoom(room.slug);
  const action = useConnectionAction();
  const { copy, exportMarkdown } = useDocumentText();
  const file = room.files.find(item => titleOf(item).normalize("NFC") === name);
  const content = useMemo(() => file && asDocument(room.slug, file), [file, room.slug]);
  const read = async () => {
    const now = (await refetch()).data?.files.find(item => item.name === file?.name);
    return now && asDocument(room.slug, now);
  };
  const saveText = async (text: string, revision: number | undefined) => {
    try {
      const saved = await action.mutateAsync({ action: "write_file", room: room.slug, name: file?.name ?? name, body: text, revision });
      return Number(saved.revision);
    } catch (error) {
      // Another member or Harper saved in between: the page sends the same edit again, against what they saved.
      const now = await read();
      if (now && now.revision !== revision) throw new SaveConflict(now.revision ?? null);
      throw error;
    }
  };
  const title = file ? titleOf(file) : name;
  return (
    <CareerDotsDocument
      key={name}
      back={<DocumentBack title={title} onBack={onBack} toParent />}
      title={title}
      content={content}
      fresh
      loadFailed={!file}
      previewFailed={false}
      downloading={false}
      onRetry={() => void refetch()}
      onPreviewError={() => undefined}
      onDownloadPdf={() => undefined}
      onCopy={() => void copy(file?.body ?? "")}
      onExportMarkdown={() => exportMarkdown(title, file?.body ?? "")}
      onReload={read}
      onSaveText={room.role === "viewer" ? undefined : saveText}
    />
  );
}

/** `item`: the one file the page shows (/career/rooms/<room>/files/<file>). */
export function ConnectionRoomFiles({ room, item }: { room: ScreenRoomDetail; item: string | null }) {
  const t = useCareerT();
  const { locale } = useMessages();
  const navigation = useRoomNavigation();
  const controls = useLibraryControls();
  const action = useConnectionAction();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<RoomFile | null>(null);
  const canWrite = room.role !== "viewer";
  if (item) return <OpenFile room={room} name={item} onBack={() => navigation.open(room.slug, "files")} />;

  const { view, sort, query } = controls;
  const files = room.files
    .filter(file => !query || titleOf(file).toLowerCase().includes(query))
    .sort((left, right) => sort === "name"
      ? titleOf(left).localeCompare(titleOf(right), locale === "ko" ? "ko" : "en")
      : Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  const add = canWrite ? (
    <DotsButton size="md" variant="primary" onClick={() => setAdding(true)}>
      <DotsIcon icon={PlusSign} variant="control" animateOnHover />
      {t("career.dots.library.add", "추가")}
    </DotsButton>
  ) : null;
  return (
    <>
      {room.files.length ? (
        <LibraryPage title={t("career.sky.documents", "자료")} controls={controls} add={add}>
          {files.length ? (
            <LibraryItems view={view}>
              {files.map(file => (
                <LibraryCard
                  key={file.name}
                  view={view}
                  icon={<DotsIcon icon={Notebook} variant="inline" className={cn(LIBRARY_CARD.icon, LIBRARY_TONE.document)} />}
                  name={titleOf(file)}
                  kindLabel={t("career.dots.library.kind.document", "문서")}
                  meta={libraryDate(Date.parse(file.updatedAt), locale)}
                  preview={<LibraryTextPreview text={file.body} />}
                  onOpen={() => navigation.openFile(room.slug, titleOf(file))}
                  menu={canWrite ? (
                    <ActionDropdown align="end" trigger={<LibraryMenuTrigger label={t("career.profile.documents.actions", "문서 메뉴")} />}>
                      <ActionDropdownItem tone="danger" onSelect={() => setDeleting(file)}>
                        <DotsIcon icon={Delete02} variant="inline" />
                        {t("career.profile.documents.delete", "문서 삭제")}
                      </ActionDropdownItem>
                    </ActionDropdown>
                  ) : undefined}
                />
              ))}
            </LibraryItems>
          ) : (
            <p className={LIBRARY.empty} role="status">
              {t("career.dots.library.search_empty", "‘{query}’에 맞는 자료가 없어요.", { values: { query: controls.search.trim() } })}
            </p>
          )}
        </LibraryPage>
      ) : (
        <DotsEmpty
          face={<HarperFace state="idle" size={56} />}
          title={t("career.connections.room.files_empty_title", "아직 자료가 없어요")}
          body={t("career.connections.room.files_empty", "회사 소개나 팀이 일하는 방식을 적어 두면 Harper가 이 방에서 일할 때 읽어요.")}
        >
          {add}
        </DotsEmpty>
      )}
      {adding ? <NewFile room={room.slug} onClose={() => setAdding(false)} /> : null}
      <ConnConfirm
        open={deleting !== null}
        title={t("career.connections.room.file_delete_title", "‘{name}’을 지울까요?", { values: { name: deleting ? titleOf(deleting) : "" } })}
        body={action.isError
          ? t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.")
          : t("career.connections.room.file_delete_body", "이 방의 모두에게서 사라져요.")}
        confirm={t("career.connections.delete", "삭제")}
        pending={action.isPending}
        onConfirm={() => {
          if (deleting) action.mutate({ action: "delete_file", room: room.slug, name: deleting.name }, { onSuccess: () => setDeleting(null) });
        }}
        onClose={() => {
          setDeleting(null);
          action.reset();
        }}
      />
    </>
  );
}
