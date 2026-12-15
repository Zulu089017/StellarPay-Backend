import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  Account,
  Address as ScAddress,
  Transaction,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { buildApp } from "../index.js";
import { config } from "../config.js";
import { clearOnchainCache } from "../stellar/reader.js";

/*
 * Issue #73 / X-4: every number served by the read endpoints is decoded from a
 * mocked Soroban RPC simulation and compared, with exact integer equality,
 * against fixtures derived independently from the contract formulas. No live
 * testnet is used. A 1-base-unit difference fails the comparison.
 */

const USER = "GCRYCZKNP7LC6EXKGKMGBBS6VDGIU5SCMFNXTESOIQUSWYBG3NDXR5YA";
const ORACLE_SCALE = 10_000_000n;

interface AssetFixture {
  totalDeposit: bigint;
  totalBorrow: bigint;
  borrowIndex: bigint;
  borrowApyBps: number;
  price7: bigint;
  thresholdBps: number;
  collateral: bigint;
  debt: bigint;
}

type Fixture = Record<string, AssetFixture>;

interface Views {
  totalSupply: Record<string, string>;
  totalBorrow: Record<string, string>;
  borrowIndex: Record<string, string>;
  collateral: Record<string, string>;
  debt: Record<string, string>;
  healthFactor: number | null;
}

function makeFixture(): Fixture {
  return {
    XLM: {
      totalDeposit: 500_000_000_000n,
      totalBorrow: 200_000_000_000n,
      borrowIndex: 1_234_567_890_123_456_789n,
      borrowApyBps: 700,
      price7: 5_000_000n, // $0.50
      thresholdBps: 8500,
      collateral: 1_000_000_000n, // 100 XLM
      debt: 0n,
    },
    USDC: {
      totalDeposit: 900_000_000_000n,
      totalBorrow: 30_000_000_000n,
      borrowIndex: 1_000_000_000_000_000_500n,
      borrowApyBps: 200,
      price7: 10_000_000n, // $1.00
      thresholdBps: 9000,
      collateral: 0n,
      debt: 250_000_001n, // deliberately non-integral health factor
    },
  };
}

function usdValue(price7: bigint, amount: bigint): bigint {
  return (amount * price7) / ORACLE_SCALE;
}

/** Independently reconstruct the six X-4 values from raw mocked chain state. */
function expectedViews(state: Fixture): Views {
  const views: Views = {
    totalSupply: {},
    totalBorrow: {},
    borrowIndex: {},
    collateral: {},
    debt: {},
    healthFactor: null,
  };
  let weightedCollateral = 0n;
  let debtValue = 0n;

  for (const [asset, f] of Object.entries(state)) {
    views.totalSupply[asset] = f.totalDeposit.toString();
    views.totalBorrow[asset] = f.totalBorrow.toString();
    views.borrowIndex[asset] = f.borrowIndex.toString();
    views.collateral[asset] = f.collateral.toString();
    views.debt[asset] = f.debt.toString();
    if (f.collateral > 0n) {
      weightedCollateral += usdValue(f.price7, f.collateral) * BigInt(f.thresholdBps);
    }
    if (f.debt > 0n) {
      debtValue += usdValue(f.price7, f.debt);
    }
  }

  if (debtValue > 0n) {
    const scaled = (weightedCollateral * 1_000_000n) / (debtValue * 10_000n);
    views.healthFactor = Number(scaled) / 1_000_000;
  }
  return views;
}

function compareViews(actual: Views, expected: Views): string[] {
  const mismatches: string[] = [];
  const mapFields = ["totalSupply", "totalBorrow", "borrowIndex", "collateral", "debt"] as const;

  for (const field of mapFields) {
    const assets = new Set([...Object.keys(expected[field]), ...Object.keys(actual[field])]);
    for (const asset of assets) {
      const exp = expected[field][asset];
      const act = actual[field][asset];
      if (exp !== act) {
        const delta =
          exp !== undefined && act !== undefined
            ? (BigInt(act) - BigInt(exp)).toString()
            : "missing";
        mismatches.push(`${field}.${asset}: expected ${exp}, actual ${act}, delta ${delta}`);
      }
    }
  }

  if (actual.healthFactor !== expected.healthFactor) {
    const delta =
      actual.healthFactor !== null && expected.healthFactor !== null
        ? (actual.healthFactor - expected.healthFactor).toString()
        : "missing";
    mismatches.push(
      `healthFactor: expected ${expected.healthFactor}, actual ${actual.healthFactor}, delta ${delta}`,
    );
  }
  return mismatches;
}

function invocation(tx: Transaction) {
  const op = tx.operations[0] as unknown as {
    func: {
      invokeContract(): {
        functionName(): { toString(): string };
        contractAddress(): unknown;
        args(): xdr.ScVal[];
      };
    };
  };
  const invoke = op.func.invokeContract();
  return {
    contract: ScAddress.fromScAddress(invoke.contractAddress() as never).toString(),
    fn: invoke.functionName().toString(),
    args: invoke.args(),
  };
}

type RpcProto = {
  getAccount(source: string): Promise<Account>;
  simulateTransaction(tx: Transaction): Promise<unknown>;
};

function installMockRpc(state: Fixture) {
  const proto = rpc.Server.prototype as unknown as RpcProto;
  const getAccount = vi
    .spyOn(proto, "getAccount")
    .mockResolvedValue(new Account(config.STELLAR_SIM_SOURCE, "1"));

  const simulate = vi
    .spyOn(proto, "simulateTransaction")
    .mockImplementation(async (tx: Transaction) => {
      const { contract, fn, args } = invocation(tx);
      const asset =
        fn === "position" || fn === "debt_of"
          ? String(scValToNative(args[1]))
          : args.length > 0
            ? String(scValToNative(args[0]))
            : "";
      let retval: xdr.ScVal;

      if (contract === config.STELLAR_LENDING_POOL) {
        const f = state[asset];
        switch (fn) {
          case "assets":
            retval = xdr.ScVal.scvVec(
              Object.keys(state).map((s) => nativeToScVal(s, { type: "symbol" })),
            );
            break;
          case "total_deposit":
            retval = nativeToScVal(f.totalDeposit, { type: "i128" });
            break;
          case "total_borrow":
            retval = nativeToScVal(f.totalBorrow, { type: "i128" });
            break;
          case "borrow_index":
            retval = nativeToScVal(f.borrowIndex, { type: "i128" });
            break;
          case "borrow_apy_bps":
            retval = nativeToScVal(f.borrowApyBps, { type: "u32" });
            break;
          case "debt_of":
            retval = nativeToScVal(f.debt, { type: "i128" });
            break;
          default:
            throw new Error(`unexpected pool simulation: ${fn}`);
        }
      } else if (contract === config.STELLAR_VAULT) {
        const f = state[asset];
        if (fn === "position") {
          retval = nativeToScVal(f.collateral, { type: "i128" });
        } else if (fn === "liq_threshold_bps") {
          retval = nativeToScVal(f.thresholdBps, { type: "u32" });
        } else {
          throw new Error(`unexpected vault simulation: ${fn}`);
        }
      } else if (contract === config.STELLAR_ORACLE && fn === "value_of") {
        const amount = scValToNative(args[1]) as bigint;
        retval = nativeToScVal(usdValue(state[asset].price7, amount), { type: "i128" });
      } else {
        throw new Error(`unexpected simulation: ${contract}.${fn}`);
      }

      return {
        transactionData: {},
        result: { retval },
      } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
    });

  return { getAccount, simulate };
}

async function readApiViews(app: FastifyInstance): Promise<Views> {
  const marketsRes = await app.inject({ method: "GET", url: "/v1/markets" });
  expect(marketsRes.statusCode).toBe(200);
  const markets = marketsRes.json() as Array<{
    asset: string;
    totalSupply: string;
    totalBorrow: string;
    borrowIndex: string;
  }>;

  const positionsRes = await app.inject({ method: "GET", url: `/v1/positions/${USER}` });
  expect(positionsRes.statusCode).toBe(200);
  const position = positionsRes.json() as {
    collateral: Record<string, string>;
    debt: Record<string, string>;
  };

  const hfRes = await app.inject({ method: "GET", url: `/v1/health-factor/${USER}` });
  expect(hfRes.statusCode).toBe(200);
  const hf = hfRes.json() as { healthFactor: number | null };

  const views: Views = {
    totalSupply: {},
    totalBorrow: {},
    borrowIndex: {},
    collateral: position.collateral,
    debt: position.debt,
    healthFactor: hf.healthFactor,
  };
  for (const market of markets) {
    views.totalSupply[market.asset] = market.totalSupply;
    views.totalBorrow[market.asset] = market.totalBorrow;
    views.borrowIndex[market.asset] = market.borrowIndex;
  }
  return views;
}

describe("X-4 API view consistency (mocked Soroban RPC)", () => {
  let state: Fixture;
  let app: FastifyInstance;
  let rpcSpies: ReturnType<typeof installMockRpc>;

  beforeEach(async () => {
    clearOnchainCache();
    state = makeFixture();
    rpcSpies = installMockRpc(state);
    app = await buildApp({ logger: false, rateLimit: false });
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
    clearOnchainCache();
  });

  it("matches chain-derived fixtures for all six X-4 values", async () => {
    const expected = expectedViews(state);
    const actual = await readApiViews(app);

    expect(compareViews(actual, expected)).toEqual([]);
    expect(actual.totalSupply.XLM).toBe("500000000000");
    expect(actual.totalBorrow.XLM).toBe("200000000000");
    expect(actual.borrowIndex.XLM).toBe("1234567890123456789");
    expect(actual.collateral.XLM).toBe("1000000000");
    expect(actual.debt.USDC).toBe("250000001");
    // Contract integer math floors at 6 decimals; not 1.699999993...
    expect(actual.healthFactor).toBe(1.699999);
  });

  it("fails loudly on a 1-base-unit total_deposit divergence in the mocked RPC", async () => {
    const expected = expectedViews(state);
    state.XLM.totalDeposit += 1n;
    clearOnchainCache();

    const actual = await readApiViews(app);
    expect(compareViews(actual, expected)).toEqual([
      "totalSupply.XLM: expected 500000000000, actual 500000000001, delta 1",
    ]);
  });

  it("returns 502 when the RPC simulation fails instead of serving partial data", async () => {
    rpcSpies.simulate.mockRejectedValue(new Error("rpc down"));

    const res = await app.inject({ method: "GET", url: "/v1/markets" });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "on-chain markets read failed" });
  });
});
