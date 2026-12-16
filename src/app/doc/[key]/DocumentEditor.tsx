"use client";

import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Bold, Heading1, Heading2, Heading3, Italic, List, ListOrdered, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createMarkdownEditorExtensions } from "@/components/ui/markdown-rich-text-editor";
import { cn } from "@/lib/cn";

type View = { access: "owner" | "shared"; title: string; body: string; version: number; savedAt: string; shared?: boolean; shareKey?: string; saved?: boolean };

const KO = {
  save: "저장", saving: "저장 중", saved: "저장됨", unsaved: "저장 안 됨",
  bold: "굵게", italic: "기울임", h1: "큰 제목", h2: "중간 제목", h3: "작은 제목", bullets: "목록", numbers: "번호 목록", more: "공유 범위",
  share: "열고 수정할 수 있는 사람", onlyMe: "나만", anyone: "링크가 있는 누구나", copy: "공유 링크 복사", copied: "복사했어요",
  conflict: "보고 계신 사이에 다른 저장이 있었어요.", keepMine: "내 글로 저장", takeTheirs: "저장된 글 보기",
  failed: "저장하지 못했어요. 다시 눌러 주세요.", tooLong: "글이 너무 길어 저장하지 못했어요.", shareFailed: "바꾸지 못했어요. 다시 해 주세요.",
  missing: "문서를 찾을 수 없어요.", missingHint: "링크가 잘렸거나, 공유가 꺼졌을 수 있어요.", loadFailed: "문서를 불러오지 못했어요.", retry: "다시 열기",
  confirm: "다른 기기에서 열었던 문서예요.", confirmHint: "받으신 메일 주소로 여는 링크를 보내 드릴게요.", confirmSend: "메일로 링크 받기", confirmSent: "보냈어요. 메일에서 링크를 눌러 주세요.", noAddress: "Harper에게 답장으로 알려 주세요.",
};
const EN: typeof KO = {
  save: "Save", saving: "Saving", saved: "Saved", unsaved: "Not saved",
  bold: "Bold", italic: "Italic", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", bullets: "Bulleted list", numbers: "Numbered list", more: "Sharing",
  share: "Who can open and edit", onlyMe: "Only me", anyone: "Anyone with the link", copy: "Copy sharing link", copied: "Copied",
  conflict: "Someone saved this document while you had it open.", keepMine: "Save mine", takeTheirs: "Show theirs",
  failed: "Not saved. Please try again.", tooLong: "The document is too long to save.", shareFailed: "That didn't change. Please try again.",
  missing: "This document can't be found.", missingHint: "The link may be cut off, or sharing was turned off.", loadFailed: "The document didn't load.", retry: "Try again",
  confirm: "This document was opened on another device.", confirmHint: "We can mail a link to the address it was sent to.", confirmSend: "Mail me a link", confirmSent: "Sent. Open the link in your mail.", noAddress: "Please reply to Harper about it.",
};

const PROSE =
  "text-[16px] leading-[1.7] text-[#1f1f1f] outline-none [&_a]:text-[#0b57d0] [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-black/15 [&_blockquote]:pl-4 [&_code]:rounded [&_code]:bg-black/5 [&_code]:px-1 [&_h1]:mb-3 [&_h1]:mt-8 [&_h1]:text-[26px] [&_h1]:font-semibold [&_h1]:leading-[1.35] [&_h2]:mb-2 [&_h2]:mt-7 [&_h2]:text-[20px] [&_h2]:font-semibold [&_h2]:leading-[1.4] [&_h3]:mb-1 [&_h3]:mt-5 [&_h3]:text-[17px] [&_h3]:font-semibold [&_hr]:my-6 [&_hr]:border-black/10 [&_img]:max-w-full [&_li>p]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-black/5 [&_pre]:p-3 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-black/15 [&_td]:px-2 [&_td]:align-top [&_th]:border [&_th]:border-black/15 [&_th]:px-2 [&_th]:text-left [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&>*:first-child]:mt-0";

const BUTTON = "rounded-md px-3.5 py-2 text-[14px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0] disabled:cursor-default";
const DARK = cn(BUTTON, "bg-[#1f1f1f] text-white hover:bg-black disabled:bg-black/[0.06] disabled:text-black/40");
const LIGHT = cn(BUTTON, "bg-black/[0.06] text-[#1f1f1f] hover:bg-black/10");

/** 여느 문서 편집 창처럼 보이는 화면. 저장은 저장을 눌렀을 때만 한다. */
export default function DocumentEditor({ docKey }: { docKey: string }) {
  // 받은 사람의 브라우저 언어. 서버는 모르므로 첫 화면은 글 없이 그린다.
  const [t, setT] = useState<typeof KO | null>(null);
  const [doc, setDoc] = useState<View | null>(null);
  const [gate, setGate] = useState<"loading" | "confirm" | "sent" | "no_address" | "missing" | "failed" | null>("loading");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const [conflict, setConflict] = useState<View | null>(null);
  const confirm = useRef<string | undefined>(undefined);
  // 저장이 오가는 동안 이어 쓴 글을 저장된 것으로 보지 않게 한다.
  const edits = useRef(0);

  const call = useCallback(
    async (input: Record<string, unknown>) => {
      const response = await fetch("/api/headhunter/doc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: docKey, confirm: confirm.current, ...input }) });
      return { status: response.status, body: (await response.json().catch(() => ({}))) as any };
    },
    [docKey],
  );

  const editor = useEditor({
    extensions: createMarkdownEditorExtensions(),
    immediatelyRender: false,
    editorProps: {
      attributes: { class: cn(PROSE, "min-h-[60vh]"), role: "textbox", "aria-multiline": "true" },
      handleClick: (_view, _pos, event) => {
        const href = (event.target as HTMLElement).closest?.("a")?.href;
        if (!href || !(event.metaKey || event.ctrlKey)) return false;
        window.open(href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    onUpdate: ({ transaction }) => {
      if (!transaction.docChanged || transaction.getMeta("loaded")) return;
      edits.current += 1;
      setDirty(true);
      setNote("");
    },
  });

  const show = useCallback(
    (next: View) => {
      if (!editor) return;
      editor.chain().setMeta("addToHistory", false).setMeta("loaded", true).setContent(next.body, { contentType: "markdown", emitUpdate: false }).run();
      setDoc(next);
      setDirty(false);
      setConflict(null);
    },
    [editor],
  );

  const open = useCallback(async () => {
    setGate("loading");
    const { status, body } = await call({ action: "open" }).catch(() => ({ status: 0, body: {} as any }));
    if (status === 404) return setGate("missing");
    if (status !== 200) return setGate("failed");
    if (body.access === "confirm") return setGate("confirm");
    document.title = body.title;
    show(body);
    setGate(null);
  }, [call, show]);

  useEffect(() => {
    setT(navigator.language.toLowerCase().startsWith("ko") ? KO : EN);
  }, []);

  useEffect(() => {
    if (!editor) return;
    if (/^#[a-f0-9]{32}$/.test(location.hash)) {
      confirm.current = location.hash.slice(1);
      history.replaceState(null, "", location.pathname);
    }
    void open();
  }, [editor, open]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useCallback(
    async (version?: number) => {
      if (!editor || !doc || !t || saving) return;
      setSaving(true);
      setNote("");
      const at = edits.current;
      const { status, body } = await call({ action: "save", body: editor.getMarkdown(), version: version ?? doc.version }).catch(() => ({ status: 0, body: {} as any }));
      setSaving(false);
      if (status === 404 || (status === 200 && body.access === "confirm")) return setGate(status === 404 ? "missing" : "confirm");
      if (status !== 200) return setNote(status === 413 ? t.tooLong : t.failed);
      if (!body.saved) return setConflict(body);
      setConflict(null);
      setDoc(body);
      if (edits.current === at) setDirty(false);
    },
    [call, doc, editor, saving, t],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      if (dirty && !conflict) void save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [conflict, dirty, save]);

  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive("bold"), italic: e?.isActive("italic"), h1: e?.isActive("heading", { level: 1 }), h2: e?.isActive("heading", { level: 2 }), h3: e?.isActive("heading", { level: 3 }),
      bullets: e?.isActive("bulletList"), numbers: e?.isActive("orderedList"),
    }),
  });

  if (!t) return <main className="min-h-dvh bg-white" />;
  if (gate)
    return (
      <main className="flex min-h-dvh items-center justify-center bg-white px-6 text-center text-[15px] leading-[1.6] text-[#1f1f1f]" lang={t === KO ? "ko" : "en"}>
        {gate === "loading" ? null : (
          <div className="flex max-w-[360px] flex-col items-center gap-2">
            <p className="font-medium">{gate === "missing" ? t.missing : gate === "failed" ? t.loadFailed : t.confirm}</p>
            <p className="text-black/60" role="status">
              {gate === "missing" ? t.missingHint : gate === "confirm" ? t.confirmHint : gate === "sent" ? t.confirmSent : gate === "no_address" ? t.noAddress : ""}
            </p>
            {gate === "failed" ? <button type="button" className={cn(DARK, "mt-3")} onClick={() => void open()}>{t.retry}</button> : null}
            {gate === "confirm" ? (
              <button
                type="button"
                className={cn(DARK, "mt-3")}
                onClick={async () => {
                  const { status, body } = await call({ action: "confirm", language: t === KO ? "ko" : "en" }).catch(() => ({ status: 0, body: {} as any }));
                  setGate(status === 200 ? "sent" : body.error === "no_address" ? "no_address" : "failed");
                }}
              >
                {t.confirmSend}
              </button>
            ) : null}
          </div>
        )}
      </main>
    );

  const chain = () => editor!.chain().focus();
  const tools = [
    { label: t.bold, icon: Bold, on: on?.bold, run: () => chain().toggleBold().run() },
    { label: t.italic, icon: Italic, on: on?.italic, run: () => chain().toggleItalic().run() },
    null,
    { label: t.h1, icon: Heading1, on: on?.h1, run: () => chain().toggleHeading({ level: 1 }).run() },
    { label: t.h2, icon: Heading2, on: on?.h2, run: () => chain().toggleHeading({ level: 2 }).run() },
    { label: t.h3, icon: Heading3, on: on?.h3, run: () => chain().toggleHeading({ level: 3 }).run() },
    null,
    { label: t.bullets, icon: List, on: on?.bullets, run: () => chain().toggleBulletList().run() },
    { label: t.numbers, icon: ListOrdered, on: on?.numbers, run: () => chain().toggleOrderedList().run() },
  ];

  return (
    <main className="min-h-dvh bg-white" lang={t === KO ? "ko" : "en"}>
      <header className="sticky top-0 z-10 border-b border-black/10 bg-white">
        <div className="flex flex-wrap items-center gap-x-4 px-3 py-2 sm:flex-nowrap sm:px-5">
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-[#1f1f1f]">{doc!.title}</h1>
          <div className="order-last flex w-full items-center gap-0.5 overflow-x-auto pt-1.5 sm:order-none sm:w-auto sm:pt-0" role="toolbar" aria-label={t === KO ? "서식" : "Formatting"}>
            {tools.map((tool, i) =>
              tool ? (
                <button
                  key={tool.label} type="button" title={tool.label} aria-label={tool.label} aria-pressed={Boolean(tool.on)}
                  // 누르는 동안 고른 글이 풀리지 않게 한다.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={tool.run}
                  className={cn("flex size-9 flex-none items-center justify-center rounded-md text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:outline-2 focus-visible:outline-[#0b57d0]", tool.on && "bg-black/10")}
                >
                  <tool.icon className="size-[18px]" strokeWidth={2} aria-hidden />
                </button>
              ) : (
                <span key={i} aria-hidden className="mx-1 h-5 w-px flex-none bg-black/10" />
              ),
            )}
          </div>
          <div className="flex flex-none items-center justify-end gap-2 sm:flex-1">
            <span className="text-[13px] text-black/60" role="status">{note || (saving ? t.saving : dirty ? t.unsaved : t.saved)}</span>
            {doc!.access === "owner" ? <Sharing t={t} doc={doc!} change={async (shared) => {
              const { status, body } = await call({ action: "share", shared }).catch(() => ({ status: 0, body: {} as any }));
              if (status === 200 && body.access === "owner") setDoc((d) => d && { ...d, shared: body.shared, shareKey: body.shareKey });
              else setNote(t.shareFailed);
            }} /> : null}
            <button type="button" className={DARK} disabled={!dirty || saving || Boolean(conflict)} onClick={() => void save()}>{t.save}</button>
          </div>
        </div>
        {conflict ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 border-t border-black/10 bg-[#fff8e1] px-3 py-2 text-[14px] text-[#1f1f1f] sm:px-5">
            <span className="mr-auto">{t.conflict}</span>
            <button type="button" className={LIGHT} onClick={() => show(conflict)}>{t.takeTheirs}</button>
            <button type="button" className={DARK} onClick={() => void save(conflict.version)}>{t.keepMine}</button>
          </div>
        ) : null}
      </header>
      <div className="mx-auto w-full max-w-[760px] px-5 pb-[30vh] pt-10 sm:px-8">
        <EditorContent editor={editor} />
      </div>
    </main>
  );
}

/** "…": 받은 사람이 공유 범위를 바꾸고 공유 링크를 복사한다. */
function Sharing({ t, doc, change }: { t: typeof KO; doc: View; change: (shared: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const link = `${location.origin}/doc/${doc.shareKey}`;

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" title={t.more} aria-label={t.more} aria-expanded={open} onClick={() => setOpen(!open)} className="flex size-9 items-center justify-center rounded-md text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:outline-2 focus-visible:outline-[#0b57d0]">
        <MoreHorizontal className="size-[18px]" aria-hidden />
      </button>
      {open ? (
        <fieldset disabled={busy} className="absolute right-0 top-11 w-[260px] rounded-lg border border-black/10 bg-white p-3 text-[14px] text-[#1f1f1f] shadow-lg">
          <legend className="sr-only">{t.share}</legend>
          <p aria-hidden className="px-1 pb-1.5 text-[13px] text-black/60">{t.share}</p>
          {([[false, t.onlyMe], [true, t.anyone]] as const).map(([value, label]) => (
            <label key={label} className="flex cursor-pointer items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-black/[0.04]">
              <input
                type="radio" name="sharing" className="size-4 accent-[#1f1f1f]" checked={Boolean(doc.shared) === value}
                onChange={async () => {
                  setBusy(true);
                  setCopied(false);
                  await change(value);
                  setBusy(false);
                }}
              />
              {label}
            </label>
          ))}
          {doc.shared ? (
            <button
              type="button" className={cn(LIGHT, "mt-2 w-full")}
              onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => window.prompt(t.copy, link))}
            >
              {copied ? t.copied : t.copy}
            </button>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}
