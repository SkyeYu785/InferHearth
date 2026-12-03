import { call } from "./api";
import type { EmbeddingResult, RerankResult } from "@/types";

export const testEmbeddings = (deploymentId: string, input: string) =>
  call<EmbeddingResult>("test_embeddings", { deploymentId, input });

export const testRerank = (
  deploymentId: string,
  query: string,
  documents: string[],
  topN?: number,
) =>
  call<RerankResult>("test_rerank", {
    deploymentId,
    query,
    documents,
    topN: topN ?? null,
  });
