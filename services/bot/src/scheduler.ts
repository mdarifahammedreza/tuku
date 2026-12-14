import cron from "node-cron";
import { Profile, TIMEZONE, User, asSystem, deliverReport, duePeriods, getProfile, scheduledPeriod, withUser, type ReportType } from "@finance/core";
import { log } from "./log";

export type Sender = (chatId: number, text: string) => Promise<unknown>;

/** Runs fn for every user who has a report chat and isn't blocked, one at a time. */
export async function forEachUser(fn: () => Promise<void>) {
  const [profiles, blocked] = await asSystem(() =>
    Promise.all([Profile.find({ "reporting.chatId": { $type: "number" } }, { userId: 1 }).lean(), User.find({ blocked: true }, { _id: 1 }).lean()]),
  );
  const skip = new Set(blocked.map((u) => u._id.toString()));
  for (const p of profiles) {
    if (skip.has(p.userId.toString())) continue;
    try {
      await withUser(p.userId, fn);
    } catch (e) {
      log("error", "user_report_error", { userId: p.userId.toString(), error: String(e) });
    }
  }
}

/** Sends one report to the user in context (see forEachUser). */
export async function runReport(type: ReportType, now: Date, send: Sender, period = scheduledPeriod(type, now)) {
  const profile = await getProfile();
  if (profile.reporting?.[type] === false) return;
  // Never send a new user reports for periods that ended before they signed up.
  if (profile.createdAt && period.end <= profile.createdAt) return;
  const chatId = profile.reporting?.chatId;
  if (!chatId) return;
  const r = await deliverReport(type, period, (text) => send(chatId, text), now);
  if (r.status !== "skipped") log(r.status === "delivered" ? "info" : "error", "report_run", { type, period: period.label, ...r });
}

/** Re-attempts anything due but not yet delivered (restarts, Telegram/Claude outages). */
export async function catchUp(send: Sender, now = new Date()) {
  await forEachUser(async () => {
    for (const { type, period } of duePeriods(now)) await runReport(type, now, send, period);
  });
}

export function startScheduler(send: Sender) {
  const guard = (fn: () => Promise<void>) => () => fn().catch((e) => log("error", "scheduler_error", { error: String(e) }));
  const opts = { timezone: TIMEZONE, noOverlap: true };
  cron.schedule("0 22 * * *", guard(() => forEachUser(() => runReport("daily", new Date(), send))), opts);
  cron.schedule("0 21 * * 0", guard(() => forEachUser(() => runReport("weekly", new Date(), send))), opts);
  cron.schedule("0 9 1 * *", guard(() => forEachUser(() => runReport("monthly", new Date(), send))), opts);
  cron.schedule("*/15 * * * *", guard(() => catchUp(send)), opts);
  setTimeout(guard(() => catchUp(send)), 10_000);
  log("info", "scheduler_started", { timezone: TIMEZONE });
}
