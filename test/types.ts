// Type-checked by `npm test`; never called.
import type { Nuvion } from "../dist/esm/index.js";

export async function uploadedDocumentId(nuvion: Nuvion): Promise<string> {
  const { document } = await nuvion.documents.upload({ key: "identity", file: "aGk=" });
  return document.id;
}
