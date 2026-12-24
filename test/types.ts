// Type-checked by `npm test`; never called.
import type { Nuvion } from "../dist/esm/index.js";

export async function uploadedDocumentId(nuvion: Nuvion): Promise<string> {
  // `key` is optional.
  const { document } = await nuvion.documents.upload({ description: "Utility bill", file: "aGk=" });
  return document.id;
}

export function descriptionIsRequired(nuvion: Nuvion) {
  // @ts-expect-error Nuvion answers 422 without a `description`.
  return nuvion.documents.upload({ key: "identity", file: "aGk=" });
}
