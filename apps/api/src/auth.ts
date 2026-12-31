// API Authentication Module
// Supports JWT-based auth for dashboard users and API-key auth for service-to-service.

import { createHmac, randomBytes, timingSafeEqual } from "crypto";

export interface AuthUser {
  id: string;
  publicKey: string; // Stellar public key
  role: "user" | "admin" | "service";
}

export interface ApiKey {
  key: string;
  name: string;
  service: string;
  createdAt: string;
  expiresAt: string | null;
}

// ── JWT-like token ──

const CONFIGURED_SECRET = process.env.AUTH_SECRET;
if (!CONFIGURED_SECRET && process.env.NODE_ENV === "production") {
  throw new Error("AUTH_SECRET must be set in production");
}
// A random per-process secret is acceptable for local tests only: tokens do
// not survive a restart, which is loud enough to notice.
const TOKEN_SECRET = CONFIGURED_SECRET ?? randomBytes(32).toString("hex");
const TOKEN_TTL_SECONDS = 86_400;
const ALLOWED_ROLES = new Set<AuthUser["role"]>(["user", "admin", "service"]);

function sign(data: string): string {
  return createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");
}

function signaturesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createToken(user: AuthUser, opts: { ttlSeconds?: number } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = opts.ttlSeconds ?? TOKEN_TTL_SECONDS;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      pub: user.publicKey,
      role: user.role,
      iat: now,
      exp: now + ttl,
    }),
  ).toString("base64url");

  return `${header}.${payload}.${sign(`${header}.${payload}`)}`;
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    if (!header || !payload || !signature) return null;

    // Reject any algorithm other than the one this service signs with.
    const headerObj = JSON.parse(Buffer.from(header, "base64url").toString());
    if (!headerObj || typeof headerObj !== "object" || headerObj.alg !== "HS256") return null;

    if (!signaturesMatch(signature, sign(`${header}.${payload}`))) return null;

    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!decoded || typeof decoded !== "object") return null;

    const now = Math.floor(Date.now() / 1000);
    // `exp` is mandatory: a token without an expiry never becomes invalid.
    if (typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp) || decoded.exp <= now) {
      return null;
    }
    if (typeof decoded.sub !== "string" || decoded.sub.length === 0) return null;
    if (!ALLOWED_ROLES.has(decoded.role)) return null;

    return {
      id: decoded.sub,
      publicKey: typeof decoded.pub === "string" ? decoded.pub : "",
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

// ── API Key Management ──

const API_KEYS = new Map<string, ApiKey>();

export function createApiKey(name: string, service: string): ApiKey {
  const key = `spg_${randomBytes(24).toString("hex")}`;
  const apiKey: ApiKey = {
    key,
    name,
    service,
    createdAt: new Date().toISOString(),
    expiresAt: null,
  };
  API_KEYS.set(key, apiKey);
  return apiKey;
}

export function validateApiKey(key: string): ApiKey | null {
  return API_KEYS.get(key) || null;
}

export function revokeApiKey(key: string): boolean {
  return API_KEYS.delete(key);
}

// ── Middleware ──

export function authMiddleware(request: { headers: Record<string, string> }): AuthUser | null {
  const authHeader = request.headers["authorization"];
  if (!authHeader) return null;

  // Bearer token (JWT)
  if (authHeader.startsWith("Bearer ")) {
    return verifyToken(authHeader.slice(7));
  }

  // API Key
  if (authHeader.startsWith("ApiKey ")) {
    const apiKey = validateApiKey(authHeader.slice(7));
    if (apiKey) {
      return {
        id: `service:${apiKey.service}`,
        publicKey: "",
        role: "service",
      };
    }
  }

  return null;
}
