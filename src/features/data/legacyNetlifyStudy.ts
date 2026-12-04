import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";

// The release build deliberately does not expose the old ownerless Netlify storage.
export const legacyNetlifyStudyRecovery =
  "This older server-backed study is unavailable. If you have the original file, use Import data to add it as a new study. This entry and its existing reports will not be replaced.";

export function isLegacyNetlifyStudy(dataset: ImportedDatasetRecord): boolean {
  return dataset.remote?.provider === "netlify";
}
