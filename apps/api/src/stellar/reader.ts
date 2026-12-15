import {
  Account,
  Address as ScAddress,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "../config.js";

/**
 * Read-only Soroban views. Every number returned here comes from a contract
 * simulation — there is no synthetic fallback. A failed simulation throws so
 * the route can return 502 rather than serve invented data.
 */

const server = new rpc.Server(config.STELLAR_RPC);
// `oracle.value_of` returns amount_7dec * price / 1e7; the deploy scripts seed
// prices scaled by 1e7 (USDC = 10_000_000 for $1.00), so the result is a
// 7-decimal USD value, not 14-decimal as the contract doc comment says.
const ORACLE_USD_DECIMALS = 7;
const TX_TIMEOUT_SECONDS = 30;
const SIM_TIMEOUT_MS = 10_000;

const CACHE_TTL_MS = 10_000;
const cache = new Map<string, { value: unknown; expires: number }>();

let sourceAccount: Account | null = null;
let sourceAccountExpires = 0;

/** Clears the short-lived read cache; used by tests that change simulated state. */
export function clearOnchainCache(): void {
  cache.clear();
  sourceAccount = null;
  sourceAccountExpires = 0;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function getSourceAccount(): Promise<Account> {
  if (sourceAccount && Date.now() < sourceAccountExpires) return sourceAccount;
  sourceAccount = await withTimeout(
    server.getAccount(config.STELLAR_SIM_SOURCE),
    SIM_TIMEOUT_MS,
    "getAccount",
  );
  sourceAccountExpires = Date.now() + 30_000;
  return sourceAccount;
}

function cacheKey(contract: string, fn: string, args: xdr.ScVal[]): string {
  return `${contract}:${fn}:${args.map((a) => a.toXDR("base64")).join(",")}`;
}

async function simulate<T>(contract: string, fn: string, args: xdr.ScVal[]): Promise<T> {
  const cached = cache.get(cacheKey(contract, fn, args));
  if (cached && cached.expires > Date.now()) return cached.value as T;

  const account = await getSourceAccount();
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: config.STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build();

  const sim = await withTimeout(server.simulateTransaction(tx), SIM_TIMEOUT_MS, `${fn} simulation`);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`${fn} simulation failed: ${sim.error}`);
  }
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error(`${fn} simulation returned no result`);
  }

  const value = scValToNative(sim.result.retval) as T;
  cache.set(cacheKey(contract, fn, args), { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}

function sym(value: string): xdr.ScVal {
  return nativeToScVal(value, { type: "symbol" });
}

function addr(value: string): xdr.ScVal {
  return ScAddress.fromString(value).toScVal();
}

function i128(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "i128" });
}

export function isValidStellarAddress(value: string): boolean {
  return StrKey.isValidEd25519PublicKey(value);
}

export interface ChainMarket {
  asset: string;
  totalSupply: string;
  totalBorrow: string;
  borrowIndex: string;
  utilization: number;
  supplyApy: number;
  borrowApy: number;
  /** Supply value in USD at oracle prices. Present on /v1/stats. */
  supplyUsd?: number;
  /** Borrow value in USD at oracle prices. Present on /v1/stats. */
  borrowUsd?: number;
}

export interface ChainPosition {
  collateral: Record<string, string>;
  debt: Record<string, string>;
}

export interface ChainHealthFactor {
  healthFactor: number | null;
  status: "ok" | "warn" | "liquidatable";
  collateralValueUsd: number;
  debtValueUsd: number;
}

export interface ProtocolStats {
  tvlUsd: number;
  totalBorrowUsd: number;
  utilization: number;
  markets: ChainMarket[];
}

const FALLBACK_ASSETS = config.STELLAR_MARKET_ASSETS.split(",")
  .map((asset) => asset.trim())
  .filter(Boolean);

/** On-chain totals cannot be negative; the deployed pool reports a corrupt
 * negative `total_borrow` for one asset after the pre-fix liquidation bug, so
 * treat impossible values as zero rather than serving negative amounts. */
function nonNegative(value: unknown): bigint {
  const n = BigInt(value as bigint);
  return n < 0n ? 0n : n;
}

async function listAssets(): Promise<string[]> {
  try {
    return await simulate<string[]>(config.STELLAR_LENDING_POOL, "assets", []);
  } catch (err) {
    // Older deployments predate the `assets()` view. The configured market
    // list is still read from the chain; a wrong entry fails on its own call.
    if (FALLBACK_ASSETS.length > 0) return FALLBACK_ASSETS;
    throw err;
  }
}

export async function getOnchainMarkets(assets?: string[]): Promise<ChainMarket[]> {
  const list = assets ?? (await listAssets());
  return Promise.all(
    list.map(async (asset) => {
      const [totalSupply, totalBorrow, borrowIndex, borrowApyBps] = await Promise.all([
        simulate<bigint>(config.STELLAR_LENDING_POOL, "total_deposit", [sym(asset)]),
        simulate<bigint>(config.STELLAR_LENDING_POOL, "total_borrow", [sym(asset)]),
        simulate<bigint>(config.STELLAR_LENDING_POOL, "borrow_index", [sym(asset)]),
        simulate<number>(config.STELLAR_LENDING_POOL, "borrow_apy_bps", [sym(asset)]),
      ]);
      const supply = nonNegative(totalSupply);
      const debt = nonNegative(totalBorrow);
      const utilization = supply === 0n ? 0 : Number((debt * 10_000n) / supply) / 10_000;
      const borrowApy = Number(borrowApyBps) / 10_000;
      return {
        asset,
        totalSupply: supply.toString(),
        totalBorrow: debt.toString(),
        borrowIndex: nonNegative(borrowIndex).toString(),
        utilization,
        supplyApy: borrowApy * utilization * 0.9,
        borrowApy,
      };
    }),
  );
}

export async function getOnchainPosition(user: string): Promise<ChainPosition> {
  const assets = await listAssets();
  const collateral: Record<string, string> = {};
  const debt: Record<string, string> = {};
  await Promise.all(
    assets.map(async (asset) => {
      const [position, borrowed] = await Promise.all([
        simulate<bigint>(config.STELLAR_VAULT, "position", [addr(user), sym(asset)]),
        simulate<bigint>(config.STELLAR_LENDING_POOL, "debt_of", [addr(user), sym(asset)]),
      ]);
      collateral[asset] = nonNegative(position).toString();
      debt[asset] = nonNegative(borrowed).toString();
    }),
  );
  return { collateral, debt };
}

async function usdValue(asset: string, amount: bigint): Promise<number> {
  const raw = BigInt(
    await simulate<bigint>(config.STELLAR_ORACLE, "value_of", [sym(asset), i128(amount)]),
  );
  return Number(raw) / 10 ** ORACLE_USD_DECIMALS;
}

/** USD value for a basket of token amounts, one oracle call per asset. */
export async function valueAssetsUsd(amounts: Record<string, bigint>): Promise<number> {
  const entries = Object.entries(amounts).filter(([, amount]) => amount > 0n);
  const values = await Promise.all(entries.map(([asset, amount]) => usdValue(asset, amount)));
  return values.reduce((sum, v) => sum + v, 0);
}

export async function getOnchainHealthFactor(user: string): Promise<ChainHealthFactor> {
  const assets = await listAssets();
  let weightedCollateral = 0n;
  let collateralValue = 0n;
  let debtValue = 0n;

  for (const asset of assets) {
    const [position, borrowed] = await Promise.all([
      simulate<bigint>(config.STELLAR_VAULT, "position", [addr(user), sym(asset)]),
      simulate<bigint>(config.STELLAR_LENDING_POOL, "debt_of", [addr(user), sym(asset)]),
    ]);

    if (nonNegative(position) > 0n) {
      const [value, threshold] = await Promise.all([
        simulate<bigint>(config.STELLAR_ORACLE, "value_of", [sym(asset), i128(BigInt(position))]),
        simulate<number>(config.STELLAR_VAULT, "liq_threshold_bps", [sym(asset)]),
      ]);
      collateralValue += BigInt(value);
      weightedCollateral += BigInt(value) * BigInt(threshold);
    }
    if (nonNegative(borrowed) > 0n) {
      debtValue += BigInt(
        await simulate<bigint>(config.STELLAR_ORACLE, "value_of", [
          sym(asset),
          i128(BigInt(borrowed)),
        ]),
      );
    }
  }

  const collateralValueUsd = Number(collateralValue) / 10 ** ORACLE_USD_DECIMALS;
  const debtValueUsd = Number(debtValue) / 10 ** ORACLE_USD_DECIMALS;
  if (debtValue === 0n) {
    return { healthFactor: null, status: "ok", collateralValueUsd, debtValueUsd };
  }
  const scaled = (weightedCollateral * 1_000_000n) / (debtValue * 10_000n);
  const healthFactor = Number(scaled) / 1_000_000;
  return {
    healthFactor,
    status: healthFactor < 1 ? "liquidatable" : healthFactor < 1.2 ? "warn" : "ok",
    collateralValueUsd,
    debtValueUsd,
  };
}

export async function getProtocolStats(): Promise<ProtocolStats> {
  const markets = await getOnchainMarkets();
  let tvlUsd = 0;
  let totalBorrowUsd = 0;
  const pricedMarkets: ChainMarket[] = [];
  for (const market of markets) {
    const [supplyUsd, borrowUsd] = await Promise.all([
      usdValue(market.asset, BigInt(market.totalSupply)),
      usdValue(market.asset, BigInt(market.totalBorrow)),
    ]);
    tvlUsd += supplyUsd;
    totalBorrowUsd += borrowUsd;
    pricedMarkets.push({ ...market, supplyUsd, borrowUsd });
  }
  return {
    tvlUsd,
    totalBorrowUsd,
    utilization: tvlUsd === 0 ? 0 : totalBorrowUsd / tvlUsd,
    markets: pricedMarkets,
  };
}
