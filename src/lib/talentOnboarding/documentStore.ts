import { sanitizeMultilineDbText } from "@/lib/textSanitization";
import { GENERATED_RESUME_ORIGIN, readResumeContent } from "@/lib/resumes/schema";
import { resumeMarkdown } from "@/lib/resumes/template";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import {
  TALENT_RESUME_BUCKET,
  type TalentDocumentResponse,
  type TalentDocumentRow,
} from "@/lib/talentOnboarding/models";

const TALENT_DOCUMENT_SELECT =
  "id, talent_id, kind, file_name, description, storage_path, content_type, size_bytes, content_sha256, extracted_text, is_public, is_primary, is_deleted, created_at, updated_at, origin_type, origin_id, structured_content, revision";

export async function fetchTalentDocuments(args: {
  admin: TalentAdminClient;
  userId: string;
  kind?: string;
}) {
  const { admin, userId, kind } = args;
  let query = admin
    .from("talent_documents")
    .select(TALENT_DOCUMENT_SELECT)
    .eq("talent_id", userId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false });

  if (kind) {
    query = query.eq("kind", kind);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message ?? "Failed to fetch talent documents");
  }

  return (data ?? []) as TalentDocumentRow[];
}

export async function fetchTalentDocument(args: {
  admin: TalentAdminClient;
  documentId: string;
  includeDeleted?: boolean;
  userId: string;
}) {
  let query = args.admin
    .from("talent_documents")
    .select(TALENT_DOCUMENT_SELECT)
    .eq("id", args.documentId)
    .eq("talent_id", args.userId);

  if (!args.includeDeleted) {
    query = query.eq("is_deleted", false);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to fetch talent document");
  }

  return (data ?? null) as TalentDocumentRow | null;
}

export async function fetchActiveTalentDocumentByOrigin(args: {
  admin: TalentAdminClient;
  originId: string;
  originType: string;
  userId: string;
}) {
  const { data, error } = await args.admin
    .from("talent_documents")
    .select(TALENT_DOCUMENT_SELECT)
    .eq("talent_id", args.userId)
    .eq("origin_type", args.originType)
    .eq("origin_id", args.originId)
    .eq("is_deleted", false)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to fetch generated document");
  }

  return (data ?? null) as TalentDocumentRow | null;
}

export async function fetchTalentDocumentsByIds(args: {
  admin: TalentAdminClient;
  documentIds: string[];
  userId: string;
}) {
  const documentIds = Array.from(new Set(args.documentIds)).slice(0, 5);
  if (documentIds.length === 0) return [];

  const { data, error } = await args.admin
    .from("talent_documents")
    .select(TALENT_DOCUMENT_SELECT)
    .eq("talent_id", args.userId)
    .eq("is_deleted", false)
    .in("kind", ["resume", "document"])
    .in("id", documentIds);
  if (error) {
    throw new Error(error.message ?? "Failed to fetch talent documents");
  }

  const rows = (data ?? []) as TalentDocumentRow[];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  return documentIds.flatMap((documentId) => {
    const row = rowById.get(documentId);
    return row ? [row] : [];
  });
}

export async function updateTalentDocumentExtractedText(args: {
  admin: TalentAdminClient;
  documentId: string;
  extractedText: string;
  userId: string;
}) {
  const { data, error } = await args.admin
    .from("talent_documents")
    .update({
      extracted_text: sanitizeMultilineDbText(
        args.extractedText,
        args.extractedText.length
      ),
    })
    .eq("id", args.documentId)
    .eq("talent_id", args.userId)
    .eq("is_deleted", false)
    .select(TALENT_DOCUMENT_SELECT)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to update talent document text");
  }

  return (data ?? null) as TalentDocumentRow | null;
}

// The first lines of a body Harper keeps as text (its resumes and documents, and Markdown), so a list can show the
// page itself. The list already reads extracted_text; only this much of it goes to the browser.
const PREVIEW_TEXT_CHARS = 1200;
const AUTHORED_DOCUMENT_ORIGIN_TYPE = "harper_authored_document"; // documents/authoring.ts imports this module

function documentPreviewText(document: TalentDocumentRow) {
  const keptAsText =
    document.origin_type === GENERATED_RESUME_ORIGIN ||
    document.origin_type === AUTHORED_DOCUMENT_ORIGIN_TYPE ||
    document.content_type === "text/markdown";
  if (!keptAsText) return null;
  const text =
    (document.origin_type === GENERATED_RESUME_ORIGIN && generatedResumeMarkdown(document)) ||
    document.extracted_text;
  return text ? text.slice(0, PREVIEW_TEXT_CHARS) : null;
}

// A resume Harper made keeps plain text in extracted_text; its structure gives the headings back.
function generatedResumeMarkdown(document: TalentDocumentRow) {
  try {
    return resumeMarkdown(readResumeContent(document.structured_content));
  } catch {
    return null;
  }
}

export async function serializeTalentDocuments(args: {
  admin: TalentAdminClient;
  documents: TalentDocumentRow[];
  expiresIn?: number;
}): Promise<TalentDocumentResponse[]> {
  const { admin, documents, expiresIn = 3600 } = args;

  return Promise.all(
    documents.map(async (document) => {
      const signed = document.origin_type !== GENERATED_RESUME_ORIGIN && document.storage_path
        ? await admin.storage
            .from(TALENT_RESUME_BUCKET)
            .createSignedUrl(document.storage_path, expiresIn)
        : null;

      return {
        id: document.id,
        kind: document.kind,
        fileName: document.file_name,
        description: document.description ?? null,
        storagePath: document.storage_path,
        contentType: document.content_type,
        sizeBytes: document.size_bytes,
        isPublic: document.is_public,
        isPrimary: document.is_primary,
        createdAt: document.created_at,
        updatedAt: document.updated_at,
        originType: document.origin_type,
        originId: document.origin_id,
        downloadUrl: signed?.data?.signedUrl ?? null,
        previewText: documentPreviewText(document),
      };
    })
  );
}

export function pickLatestResumeDocument(documents: TalentDocumentRow[]) {
  const eligible = documents.filter(d => d.origin_type !== GENERATED_RESUME_ORIGIN);
  return (
    eligible.find(
      (document) => document.kind === "resume" && document.is_primary
    ) ??
    eligible.find((document) => document.kind === "resume") ??
    null
  );
}

export async function syncLegacyResumeFromDocuments(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  const documents = await fetchTalentDocuments({
    admin: args.admin,
    userId: args.userId,
    kind: "resume",
  });
  let primaryResume = pickLatestResumeDocument(documents);

  if (primaryResume && !primaryResume.is_primary) {
    const { data, error: primaryError } = await args.admin
      .from("talent_documents")
      .update({ is_primary: true, is_public: true })
      .eq("id", primaryResume.id)
      .eq("talent_id", args.userId)
      .eq("is_deleted", false)
      .select(TALENT_DOCUMENT_SELECT)
      .single();
    if (primaryError) {
      throw new Error(
        primaryError.message ?? "Failed to select primary resume"
      );
    }
    primaryResume = data as TalentDocumentRow;
  }

  const { error } = await args.admin
    .from("talent_users")
    .update({
      resume_file_name: primaryResume?.file_name ?? null,
      resume_storage_path: primaryResume?.storage_path ?? null,
      resume_text: primaryResume?.extracted_text ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", args.userId);

  if (error) {
    throw new Error(error.message ?? "Failed to sync latest legacy resume");
  }

  return primaryResume;
}
