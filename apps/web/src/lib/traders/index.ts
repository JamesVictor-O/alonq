import { connection } from "next/server";
import { DatasetSource } from "./dataset-source";
import { buildFixture } from "./fixture";
import { IndexerSource } from "./indexer-source";
import type { TraderSource } from "./source";

export type SourceKind = "indexer" | "fixture";

/**
 * TRADERS_SOURCE=indexer (default): real Robinhood Chain wallets from apps/indexer at INDEXER_URL.
 * TRADERS_SOURCE=fixture: generated demo data (labelled "Demo data" in the UI), for offline work and tests.
 */
export const sourceKind = (): SourceKind => (process.env.TRADERS_SOURCE === "fixture" ? "fixture" : "indexer");

let fixture: DatasetSource | null = null;

export async function getTraderSource(): Promise<TraderSource> {
  // Trader data is per request (it changes every block): never part of a prerendered shell.
  await connection();
  if (sourceKind() === "indexer") return IndexerSource.connect();
  fixture ??= new DatasetSource(buildFixture());
  return fixture;
}

export type { TraderSource } from "./source";
