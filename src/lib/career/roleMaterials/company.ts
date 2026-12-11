import { AUTHORED_DOCUMENT_ORIGIN } from "@/lib/documents/authoring";
import { GENERATED_RESUME_ORIGIN, readResumeContent } from "@/lib/resumes/schema";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { TALENT_RESUME_BUCKET, type TalentDocumentRow } from "@/lib/talentOnboarding/models";
import type { RoleMaterial } from "./store";

export type CompanyResumeFiles = {
  /** Only explicitly assigned, accepted files use the immutable material export. */
  materialId: string | null;
  materialDocumentIds: string[];
  documents: TalentDocumentRow[];
  primaryResume: TalentDocumentRow | null;
  legacyResume: { fileName: string; storagePath: string } | null;
};

export function hasAssignedDocuments(material: RoleMaterial | null): material is RoleMaterial {
  return Boolean(material && material.source?.defaultAcceptance !== true &&
    material.source?.agentSnapshot !== true && material.documents.length > 0);
}

async function fileExists(admin: TalentAdminClient, path: string | null | undefined) {
  if (!path) return false;
  const { data } = await admin.storage.from(TALENT_RESUME_BUCKET).exists(path);
  return data;
}

function canRenderDocument(document: TalentDocumentRow) {
  if (document.origin_type === AUTHORED_DOCUMENT_ORIGIN) return Boolean(document.extracted_text?.trim());
  if (document.origin_type !== GENERATED_RESUME_ORIGIN) return false;
  try {
    readResumeContent(document.structured_content);
    return true;
  } catch {
    return false;
  }
}

async function sourceAvailable(admin: TalentAdminClient, document: TalentDocumentRow) {
  if (document.origin_type === GENERATED_RESUME_ORIGIN || document.origin_type === AUTHORED_DOCUMENT_ORIGIN)
    return canRenderDocument(document);
  return fileExists(admin, document.storage_path);
}

/** The company list and every download endpoint consume this same authorized file set.
 * Default acceptance snapshots are history, not an explicit choice of every public upload.
 * Their fallback is the owner's current primary resume; deleted uploads never revive via legacy fields.
 * A document the owner deleted leaves every shared set, including exact assigned snapshots.
 */
export async function readCompanyResumeFiles(args: {
  admin: TalentAdminClient;
  userId: string;
  material: RoleMaterial | null;
}): Promise<CompanyResumeFiles> {
  const { admin, userId, material } = args;
  const empty: CompanyResumeFiles = { materialId: null, materialDocumentIds: [], documents: [], primaryResume: null, legacyResume: null };
  if (material && material.talent_id !== userId) throw new Error("Material owner mismatch.");
  if (hasAssignedDocuments(material)) {
    const assigned = material.documents;
    const [{ data: files, error }, { data: kept, error: keptError }] = await Promise.all([
      admin.from("talent_role_material_files" as never)
        .select("document_id,storage_path").eq("material_id", material.id)
        .returns<Array<{ document_id: string; storage_path: string }>>(),
      admin.from("talent_documents").select("id")
        .eq("talent_id", userId).eq("is_deleted", false)
        .in("id", assigned.map(document => document.id)),
    ]);
    if (error) throw error;
    if (keptError) throw keptError;
    const keptIds = new Set((kept ?? []).map(row => row.id));
    const available = await Promise.all(assigned.filter(document => keptIds.has(document.id)).map(async document => {
      const file = files?.find(row => row.document_id === document.id);
      const exists = file
        ? await fileExists(admin, file.storage_path)
        : await sourceAvailable(admin, document);
      return exists ? document : null;
    }));
    const documents = available.filter((d): d is TalentDocumentRow => d !== null);
    const fallback = assigned.some(d => d.kind === "resume")
      ? empty
      : await readCompanyResumeFiles({ admin, userId, material: null });
    return { ...fallback, materialId: material.id, materialDocumentIds: documents.map(d => d.id),
      documents: [...documents, ...fallback.documents],
      primaryResume: documents.find(d => d.kind === "resume" && d.is_primary) ?? documents.find(d => d.kind === "resume") ?? fallback.primaryResume };
  }

  const { data, error } = await admin.from("talent_documents").select("*")
    .eq("talent_id", userId).eq("kind", "resume");
  if (error) throw error;
  const resumes = (data ?? []) as TalentDocumentRow[];
  const primary = resumes.find(d => d.is_primary && d.is_public && !d.is_deleted);
  if (primary) {
    if (!await sourceAvailable(admin, primary)) return empty;
    return { ...empty, documents: [primary], primaryResume: primary };
  }
  if (resumes.length) return empty;

  // Accounts predating talent_documents can still have one legacy primary upload.
  const { data: talent, error: talentError } = await admin.from("talent_users")
    .select("resume_file_name,resume_storage_path").eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (talentError) throw talentError;
  if (!talent?.resume_storage_path || !await fileExists(admin, talent.resume_storage_path)) return empty;
  return { ...empty, legacyResume: { fileName: talent.resume_file_name ?? "Resume", storagePath: talent.resume_storage_path } };
}
