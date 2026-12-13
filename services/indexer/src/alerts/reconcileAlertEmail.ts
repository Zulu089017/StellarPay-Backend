// Opt-in 1Send adapter for reconciliation mismatch alerts.
//
// Disabled by default. The JSON webhook (RECONCILE_ALERT_WEBHOOK) stays the
// live alert provider in index.ts; when email alerts are enabled the webhook
// is not configured, so the two channels never run in parallel.
//
// The message carries only the run id and per-invariant counts. Mismatch
// details, contract subjects, recipients and the API key stay out of it.

import {
  ONESEND_ONBOARDING_SENDER,
  sendEmail,
  type EmailMessage,
  type EmailResult,
  type OnesendOptions,
} from "../mailer/onesend.js";
import type { Invariant, Mismatch } from "../reconcile/rules.js";

export interface ReconcileAlert {
  runId: string;
  mismatches: Mismatch[];
}

export interface AlertEmailOptions extends OnesendOptions {
  to: string[];
  from?: string;
}

/** Email alerts are live only when explicitly enabled and given a recipient. */
export function isAlertEmailEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    env.RECONCILE_ALERT_EMAIL_ENABLED === "true" &&
    (env.RECONCILE_ALERT_EMAIL_TO ?? "").trim() !== ""
  );
}

function countByInvariant(mismatches: Mismatch[]): Array<[Invariant, number]> {
  const counts = new Map<Invariant, number>();
  for (const mismatch of mismatches) {
    counts.set(mismatch.invariant, (counts.get(mismatch.invariant) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** Build the alert message. Exported so it can be checked without a send. */
export function buildReconcileAlertMessage(
  alert: ReconcileAlert,
  to: string[],
  from: string = ONESEND_ONBOARDING_SENDER,
): EmailMessage {
  const counts = countByInvariant(alert.mismatches);
  const total = alert.mismatches.length;
  const lines = counts.map(([invariant, count]) => `${invariant}: ${count} mismatch(es)`);

  return {
    from,
    to,
    subject: `[StellarPay] reconciliation mismatch in run ${alert.runId}`,
    text: [
      `Reconciliation run ${alert.runId} found ${total} mismatch(es).`,
      "",
      ...lines,
      "",
      "Details are in the indexer logs. This message is a count-only summary.",
    ].join("\n"),
  };
}

/**
 * Send one mismatch alert. Returns the 1Send result; callers log the code
 * only, never the response body or the recipient list.
 */
export async function sendReconcileAlertEmail(
  alert: ReconcileAlert,
  options: AlertEmailOptions,
): Promise<EmailResult> {
  const message = buildReconcileAlertMessage(alert, options.to, options.from);
  return sendEmail(message, options);
}
