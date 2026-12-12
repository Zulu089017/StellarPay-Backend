// TVL Metrics Service
// Derives a TVL snapshot from the public API's on-chain stats (/v1/stats).
// The API prices every market through the oracle, so no local price table or
// synthetic data is involved.

export interface TvlSnapshot {
  timestamp: string;
  totalTvlUsd: number;
  byChain: Record<string, number>;
  byAsset: Record<string, TvlAsset>;
}

export interface TvlAsset {
  symbol: string;
  tvl: number; // in token units
  tvlUsd: number;
  supplyApy: number;
  borrowApy: number;
  utilization: number; // 0-100%
}

interface StatsMarket {
  asset: string;
  totalSupply: string;
  utilization: number;
  supplyApy: number;
  borrowApy: number;
  supplyUsd?: number;
  borrowUsd?: number;
}

interface StatsResponse {
  tvlUsd: number;
  totalBorrowUsd?: number;
  utilization?: number;
  markets: StatsMarket[];
  updatedAt?: string;
}

const BASE_UNITS = 10_000_000; // 7 decimals

export class TvlMetrics {
  private snapshots: TvlSnapshot[] = [];

  constructor(
    private readonly apiUrl: string = process.env.STELLARPAY_API_URL ??
      "http://localhost:4000",
  ) {}

  /** Read /v1/stats and convert it into a TVL snapshot. */
  async computeTvl(): Promise<TvlSnapshot> {
    const response = await fetch(new URL("/v1/stats", this.apiUrl));
    if (!response.ok) {
      throw new Error(`stats request failed: HTTP ${response.status}`);
    }

    const stats = (await response.json()) as Partial<StatsResponse>;
    if (typeof stats.tvlUsd !== "number" || !Array.isArray(stats.markets)) {
      throw new Error("stats response is missing tvlUsd or markets");
    }

    const byAsset: Record<string, TvlAsset> = {};
    for (const market of stats.markets) {
      if (typeof market.supplyUsd !== "number") {
        throw new Error(`market ${market.asset} is missing supplyUsd`);
      }
      byAsset[market.asset] = {
        symbol: market.asset,
        tvl: Number(market.totalSupply) / BASE_UNITS,
        tvlUsd: market.supplyUsd,
        supplyApy: market.supplyApy * 100,
        borrowApy: market.borrowApy * 100,
        utilization: market.utilization * 100,
      };
    }

    const snapshot: TvlSnapshot = {
      timestamp: stats.updatedAt ?? new Date().toISOString(),
      totalTvlUsd: stats.tvlUsd,
      // Only Stellar has a deployment today; the EVM bridge is not deployed.
      byChain: { stellar: stats.tvlUsd },
      byAsset,
    };

    this.snapshots.push(snapshot);
    if (this.snapshots.length > 100) {
      this.snapshots = this.snapshots.slice(-100);
    }

    return snapshot;
  }

  /** Get the latest TVL snapshot. */
  getLatest(): TvlSnapshot | null {
    return this.snapshots.length > 0
      ? this.snapshots[this.snapshots.length - 1]
      : null;
  }

  /** Get TVL change over a period (in seconds). */
  getChange(periodSeconds: number): { absolute: number; percentage: number } | null {
    if (this.snapshots.length < 2) return null;

    const now = this.snapshots[this.snapshots.length - 1];
    const cutoff = Date.now() - periodSeconds * 1000;

    for (let i = this.snapshots.length - 2; i >= 0; i--) {
      if (new Date(this.snapshots[i].timestamp).getTime() < cutoff) {
        const absolute = now.totalTvlUsd - this.snapshots[i].totalTvlUsd;
        const percentage = this.snapshots[i].totalTvlUsd > 0
          ? (absolute / this.snapshots[i].totalTvlUsd) * 100
          : 0;
        return { absolute, percentage };
      }
    }

    return null;
  }
}

export const tvlMetrics = new TvlMetrics();
