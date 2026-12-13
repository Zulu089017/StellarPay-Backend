import { describe, it, expect } from "vitest";
import { isMockMode, sendEmail, ONESEND_SEND_URL } from "../src/mailer/onesend.js";
import {
  buildReconcileAlertMessage,
  isAlertEmailEnabled,
  sendReconcileAlertEmail,
  type ReconcileAlert,
} from "../src/alerts/reconcileAlertEmail.js";
import type { Mismatch } from "../src/reconcile/rules.js";

// Synthetic data only: no real recipient, no app/customer content.
const SYNTHETIC_TO = "synthetic@example.test";
const SYNTHETIC_ALERT: ReconcileAlert = {
  runId: "run_test_0001",
  mismatches: [
    {
      invariant: "X-1",
      subject: "synthetic-path-a",
      expected: "100",
      actual: "90",
      delta: "10",
      message: "wrapped supply does not match bridge flows",
    },
    {
      invariant: "X-1",
      subject: "synthetic-path-b",
      expected: "5",
      actual: "4",
      delta: "1",
      message: "wrapped supply does not match bridge flows",
    },
    {
      invariant: "X-3",
      subject: "synthetic-unwrap-1",
      expected: "released",
      actual: "pending",
      message: "unreleased unwrap is stale",
    },
  ] satisfies Mismatch[],
};

function fakeFetch(response: {
  success?: unknown;
  message?: unknown;
  error?: unknown;
  code?: unknown;
}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("onesend mailer", () => {
  it("returns a mock result and makes no HTTP call without a key", async () => {
    const { impl, calls } = fakeFetch({ success: true, message: "req_123" });

    const result = await sendEmail(
      { from: "hi@onboarding.1send.dev", to: [SYNTHETIC_TO], subject: "s", text: "t" },
      { apiKey: "", fetchImpl: impl },
    );

    expect(result).toEqual({ success: true, message: "mock" });
    expect(calls).toHaveLength(0);
    expect(isMockMode({ apiKey: "mock" })).toBe(true);
    expect(isMockMode({ apiKey: "test-key" })).toBe(false);
  });

  it("posts to the 1Send endpoint when a key is present", async () => {
    const { impl, calls } = fakeFetch({ success: true, message: "req_123" });

    const result = await sendEmail(
      { from: "hi@onboarding.1send.dev", to: [SYNTHETIC_TO], subject: "s", text: "t" },
      { apiKey: "test-key", fetchImpl: impl },
    );

    expect(result).toEqual({ success: true, message: "req_123" });
    expect(calls[0]?.url).toBe(ONESEND_SEND_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("test-key");
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({
      to: [SYNTHETIC_TO],
      subject: "s",
    });
  });

  it("reports an error result without a code when the request throws", async () => {
    const impl = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    const result = await sendEmail(
      { from: "hi@onboarding.1send.dev", to: [SYNTHETIC_TO], subject: "s", text: "t" },
      { apiKey: "test-key", fetchImpl: impl },
    );

    expect(result).toEqual({ success: false, error: "1Send request failed." });
  });
});

describe("reconcile alert email adapter", () => {
  it("stays disabled until explicitly enabled with a recipient", () => {
    expect(isAlertEmailEnabled({})).toBe(false);
    expect(isAlertEmailEnabled({ RECONCILE_ALERT_EMAIL_ENABLED: "true" })).toBe(false);
    expect(
      isAlertEmailEnabled({
        RECONCILE_ALERT_EMAIL_ENABLED: "true",
        RECONCILE_ALERT_EMAIL_TO: SYNTHETIC_TO,
      }),
    ).toBe(true);
  });

  it("builds a count-only message from synthetic mismatches", () => {
    const message = buildReconcileAlertMessage(SYNTHETIC_ALERT, [SYNTHETIC_TO]);

    expect(message.from).toBe("hi@onboarding.1send.dev");
    expect(message.to).toEqual([SYNTHETIC_TO]);
    expect(message.subject).toContain("run_test_0001");
    expect(message.text).toContain("X-1: 2 mismatch(es)");
    expect(message.text).toContain("X-3: 1 mismatch(es)");
    // Details never leave the logs.
    expect(message.text).not.toContain("synthetic-path-a");
    expect(message.text).not.toContain("synthetic-unwrap-1");
  });

  it("uses mock mode by default so no email leaves the machine", async () => {
    const { impl, calls } = fakeFetch({ success: true, message: "req_123" });

    const result = await sendReconcileAlertEmail(SYNTHETIC_ALERT, {
      to: [SYNTHETIC_TO],
      apiKey: "mock",
      fetchImpl: impl,
    });

    expect(result).toEqual({ success: true, message: "mock" });
    expect(calls).toHaveLength(0);
  });
});
