// Server-side 1Send transactional email client.
//
// SERVER-ONLY: never import this module from a browser bundle or a client
// component. The API key lives in ONESEND_KEY (never NEXT_PUBLIC_/VITE_).
//
// Mock mode: when ONESEND_KEY is unset or set to "mock" the client makes no
// HTTP call and logs nothing about the message. Local runs therefore never
// send real email and never print recipients, payloads or tokens.

export const ONESEND_SEND_URL = "https://api.1send.dev/email/send";
export const ONESEND_STATUS_URL = "https://api.1send.dev/email/status";

/** Sender that works before a domain is verified (team members only). */
export const ONESEND_ONBOARDING_SENDER = "hi@onboarding.1send.dev";

export interface EmailMessage {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
}

/** Actionable 1Send error codes. */
export type EmailErrorCode =
  | "PLAN_REQUIRED"
  | "TRIAL_USED"
  | "MONTHLY_LIMIT"
  | "DAILY_LIMIT"
  | "HOURLY_LIMIT"
  | "ALL_RECIPIENTS_SUPPRESSED"
  | "SENDING_PAUSED"
  | (string & {});

export type EmailResult =
  | { success: true; message: string; suppressed?: string[] }
  | { success: false; error: string; code?: EmailErrorCode; suppressed?: string[] };

export interface OnesendOptions {
  /** Overrides ONESEND_KEY. Intended for tests. */
  apiKey?: string;
  /** Overrides global fetch. Intended for tests. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function resolveKey(options: OnesendOptions): string {
  return (options.apiKey ?? process.env.ONESEND_KEY ?? "").trim();
}

/** True when the key is absent or set to the literal "mock". */
export function isMockMode(options: OnesendOptions = {}): boolean {
  const key = resolveKey(options);
  return key === "" || key === "mock";
}

function parseResult(body: unknown): EmailResult {
  const value = (body ?? {}) as {
    success?: unknown;
    message?: unknown;
    error?: unknown;
    code?: unknown;
    suppressed?: unknown;
  };
  const suppressed = Array.isArray(value.suppressed)
    ? value.suppressed.filter((entry): entry is string => typeof entry === "string")
    : undefined;

  if (value.success === true) {
    return {
      success: true,
      message: typeof value.message === "string" ? value.message : "",
      ...(suppressed ? { suppressed } : {}),
    };
  }

  const result: EmailResult = {
    success: false,
    error: typeof value.error === "string" ? value.error : "1Send request was rejected.",
  };
  if (typeof value.code === "string") result.code = value.code;
  if (suppressed) result.suppressed = suppressed;
  return result;
}

/** POST one transactional email to 1Send. Returns the parsed JSON response. */
export async function sendEmail(
  message: EmailMessage,
  options: OnesendOptions = {},
): Promise<EmailResult> {
  const key = resolveKey(options);
  if (isMockMode(options)) {
    // Mock mode: no HTTP call and no message logging.
    return { success: true, message: "mock" };
  }

  const doFetch = options.fetchImpl ?? fetch;
  try {
    const response = await doFetch(ONESEND_SEND_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: key,
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
    });
    const body = await response.json().catch(() => null);
    return parseResult(body);
  } catch {
    // Never surface the request payload, recipients or the key.
    return { success: false, error: "1Send request failed." };
  }
}

/** Read the delivery status of a previously accepted request. */
export async function getEmailStatus(
  requestId: string,
  options: OnesendOptions = {},
): Promise<EmailResult> {
  const key = resolveKey(options);
  if (isMockMode(options)) {
    return { success: true, message: "mock" };
  }

  const doFetch = options.fetchImpl ?? fetch;
  try {
    const response = await doFetch(`${ONESEND_STATUS_URL}/${encodeURIComponent(requestId)}`, {
      method: "GET",
      headers: { authorization: key },
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
    });
    const body = await response.json().catch(() => null);
    return parseResult(body);
  } catch {
    return { success: false, error: "1Send status request failed." };
  }
}
