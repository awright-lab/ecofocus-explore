import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";

export interface SupabaseDatasetStoreResult {
  stored: boolean;
  dataset: ImportedDatasetRecord;
  warning?: string;
}

/** Ownerless anonymous writes are disabled. Existing external policies must also be revoked. */
export async function storeImportedDatasetInSupabase(_file: File, dataset: ImportedDatasetRecord): Promise<SupabaseDatasetStoreResult> {
  const warning = "Anonymous remote study storage is disabled until account ownership is enforced.";
  return {
    stored: false,
    warning,
    dataset: { ...dataset, importStatus: {
      status: dataset.rowCount > 0 ? "local_ready" : "metadata_only",
      label: dataset.rowCount > 0 ? "Stored locally" : "Labels only",
      detail: warning,
      updatedAt: new Date().toISOString()
    } }
  };
}
