import { afterEach, describe, expect, it, vi } from "vitest";
import { TvlMetrics } from "../src/tvl.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("TvlMetrics", () => {
  it("maps /v1/stats markets into a USD snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          tvlUsd: 100,
          markets: [
            {
              asset: "XLM",
              totalSupply: "1000000000",
              totalBorrow: "500000000",
              utilization: 0.5,
              supplyApy: 0.02,
              borrowApy: 0.03,
              supplyUsd: 100,
              borrowUsd: 50,
            },
          ],
          updatedAt: "2026-12-12T00:00:00.000Z",
        }),
      ),
    );

    const metrics = new TvlMetrics("http://api.test");
    const snapshot = await metrics.computeTvl();

    expect(snapshot.totalTvlUsd).toBe(100);
    expect(snapshot.byChain).toEqual({ stellar: 100 });
    expect(snapshot.byAsset.XLM).toEqual({
      symbol: "XLM",
      tvl: 100,
      tvlUsd: 100,
      supplyApy: 2,
      borrowApy: 3,
      utilization: 50,
    });
    expect(snapshot.timestamp).toBe("2026-12-12T00:00:00.000Z");
    expect(metrics.getLatest()).toBe(snapshot);
  });

  it("rejects a market without an oracle-priced supply value", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          tvlUsd: 1,
          markets: [
            {
              asset: "XLM",
              totalSupply: "1",
              utilization: 0,
              supplyApy: 0,
              borrowApy: 0,
            },
          ],
        }),
      ),
    );

    await expect(new TvlMetrics("http://api.test").computeTvl()).rejects.toThrow(
      "missing supplyUsd",
    );
  });

  it("surfaces an API failure instead of returning zeros", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "rpc down" }, 502)));

    await expect(new TvlMetrics("http://api.test").computeTvl()).rejects.toThrow("HTTP 502");
  });

  it("handles an empty market list without inventing assets", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ tvlUsd: 0, markets: [] })));

    const snapshot = await new TvlMetrics("http://api.test").computeTvl();
    expect(snapshot.totalTvlUsd).toBe(0);
    expect(snapshot.byAsset).toEqual({});
    expect(snapshot.byChain).toEqual({ stellar: 0 });
  });

  it("converts base units exactly, including a one-satoshi balance", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          tvlUsd: 0.0000001,
          markets: [
            {
              asset: "XLM",
              totalSupply: "1",
              utilization: 0,
              supplyApy: 0,
              borrowApy: 0,
              supplyUsd: 0.0000001,
            },
          ],
        }),
      ),
    );

    const snapshot = await new TvlMetrics("http://api.test").computeTvl();
    expect(snapshot.byAsset.XLM.tvl).toBe(1 / 10_000_000);
    expect(snapshot.byAsset.XLM.utilization).toBe(0);
  });

  it("computes TVL change and returns null when there is no earlier snapshot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ tvlUsd: 100, markets: [], updatedAt: "2026-12-13T00:00:00.000Z" }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ tvlUsd: 110, markets: [], updatedAt: "2026-12-13T00:10:00.000Z" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const metrics = new TvlMetrics("http://api.test");
    await metrics.computeTvl();
    expect(metrics.getChange(60)).toBeNull();

    vi.setSystemTime(new Date("2026-12-13T00:10:00.000Z"));

    await metrics.computeTvl();
    expect(metrics.getChange(60)).toEqual({ absolute: 10, percentage: 10 });
    vi.useRealTimers();
  });
});
