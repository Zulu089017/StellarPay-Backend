import { Connection, PublicKey } from "@solana/web3.js";
import { config } from "../config.js";
import { prisma } from "../store/db.js";
import type { SourceEvent } from "../types.js";
import { logger } from "../utils/logger.js";

const POLLER_NAME = "solana";

/** In a real implementation, the bridge is an Anchor program; we'd parse
 *  anchor events. This scaffold fetches transaction signatures and assumes
 *  the off-chain indexer stores the parsed events. */
export class SolanaWatcher {
  private conn: Connection;
  private bridge: PublicKey | null = null;
  private lastSlot: number | null = null;

  constructor() {
    this.conn = new Connection(config.SOLANA_RPC, "confirmed");
    if (config.SOLANA_PROGRAM_ID) {
      try {
        this.bridge = new PublicKey(config.SOLANA_PROGRAM_ID);
      } catch {
        logger.warn({ programId: config.SOLANA_PROGRAM_ID }, "invalid SOLANA_PROGRAM_ID");
      }
    }
    if (!this.bridge) {
      logger.warn("Solana watcher disabled: no verified bridge program configured (scaffold only)");
    }
  }

  get enabled(): boolean {
    return this.bridge !== null;
  }

  async pollOnce(): Promise<SourceEvent[]> {
    if (!this.bridge) return [];
    const head = await this.conn.getSlot();

    const sigs = await this.conn.getSignaturesForAddress(this.bridge, { limit: 100 });
    const events: SourceEvent[] = [];
    for (const s of sigs) {
      // Solana event decoding is not implemented; signatures are only logged.
      logger.debug({ sig: s.signature, slot: s.slot }, "solana bridge tx");
    }
    this.lastSlot = head;
    await prisma.cursor.upsert({
      where: { chain: POLLER_NAME },
      create: { chain: POLLER_NAME, block: BigInt(head) },
      update: { block: BigInt(head) },
    });
    return events;
  }

  async start() {
    if (!this.bridge) return;
    this.lastSlot = await this.getLastSlotFromDb();
    logger.info({ from: this.lastSlot }, "solana watcher starting");
  }

  async getLastSlotFromDb(): Promise<number | null> {
    const c = await prisma.cursor.findUnique({ where: { chain: POLLER_NAME } });
    return c ? Number(c.block) : null;
  }
}
