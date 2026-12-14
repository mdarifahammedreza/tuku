import { describe, expect, it, vi } from "vitest";
import { useTestDB } from "../../../packages/core/test/setup-db";
import { Profile, Report, Transaction, __setTestUser, asSystem, consumeLoginToken, getOrCreateUser, setTelegramReplyId, withUser } from "@finance/core";
import * as h from "../src/handlers";
import { catchUp } from "../src/scheduler";

useTestDB();

describe("multi-user", () => {
  it("rate-limits per Telegram user", () => {
    const now = 1_000;
    for (let i = 0; i < 30; i++) expect(h.allowRate(777, 30, now)).toBe(true);
    expect(h.allowRate(777, 30, now)).toBe(false);
    expect(h.allowRate(778, 30, now)).toBe(true);
    expect(h.allowRate(777, 30, now + 61_000)).toBe(true);
  });

  it("keeps each user's transactions, balances and undo separate", async () => {
    const other = await getOrCreateUser({ id: 9001, first_name: "Rahim" });
    await h.handleTransactionMessage(42, 1, "alu 30");
    await withUser(other._id, () => h.handleTransactionMessage(9001, 1, "salary 40000\nlunch 200"));
    expect(await Transaction.countDocuments()).toBe(1);
    expect(await withUser(other._id, () => Transaction.countDocuments())).toBe(2);
    expect(await h.balanceText()).toContain("-৳30");
    expect(await withUser(other._id, () => h.balanceText())).toContain("৳39,800");
    // Rahim's /undo can't touch the owner's transaction.
    await withUser(other._id, () => h.undoText(9001));
    expect(await Transaction.countDocuments({ status: "confirmed" })).toBe(1);
    expect(await withUser(other._id, () => h.recentText())).not.toContain("Alu");
  });

  it("refuses scoped queries with no user in context", async () => {
    __setTestUser(undefined);
    await expect(Transaction.countDocuments().exec()).rejects.toThrow(/no user in context/);
    expect(await asSystem(() => Transaction.countDocuments())).toBe(0);
  });

  it("new users get starter accounts; only the owner is admin and can't be blocked", async () => {
    const u = await getOrCreateUser({ id: 9002 });
    expect(u.role).toBe("user");
    expect((await withUser(u._id, () => h.accountsText()))).toContain("Cash");
    expect(await h.blockText("42", true)).toContain("not found");
    expect(await h.blockText("9002", true)).toContain("Blocked 9002");
    expect(await h.usersText()).toContain("Users:</b> 2");
  });

  it("login links work once", async () => {
    process.env.DASHBOARD_URL = "https://tuku.example.com";
    const owner = await getOrCreateUser({ id: 42 });
    const text = await h.loginText(owner._id);
    const token = text.match(/login\?t=([\w-]+)/)![1];
    expect(await consumeLoginToken(token)).toBe(owner._id.toString());
    expect(await consumeLoginToken(token)).toBeNull();
    expect(await consumeLoginToken("nope")).toBeNull();
  });
});

describe("transaction messages", () => {
  it("records several lines and replies in the expected format", async () => {
    const r = await h.handleTransactionMessage(42, 1, "alu 30\nporatha 30\ncha 15");
    expect(r.text).toContain("3 transactions recorded.");
    expect(r.text).toMatch(/Alu\s+৳30/);
    expect(r.text).toContain("Total: ৳75");
    expect(r.text).toContain("Today's expenses: ৳75");
  });

  it("saves nothing when any line is unclear", async () => {
    const r = await h.handleTransactionMessage(42, 2, "alu 30\nsomething");
    expect(r.text).toContain("Nothing was saved");
    expect(r.savedIds).toBeUndefined();
    expect(await Transaction.countDocuments()).toBe(0);
  });

  it("duplicate update does not double-save", async () => {
    await h.handleTransactionMessage(42, 3, "rickshaw 40");
    const again = await h.handleTransactionMessage(42, 3, "rickshaw 40");
    expect(again.text).toContain("Already recorded");
    expect(await Transaction.countDocuments()).toBe(1);
  });

  it("fix and undo via reply to confirmation", async () => {
    const r = await h.handleTransactionMessage(42, 4, "lunch 150");
    await setTelegramReplyId(r.savedIds!, 500);
    expect(await h.fixText(42, "120", 500)).toContain("৳120");
    expect(await h.fixText(42, "category transport")).toContain("Transport");
    expect(await h.undoText(42, 500)).toContain("Reversed");
    expect(await h.periodText("today")).toContain("Expenses: ৳0");
  });

  it("accounts, default and opening balance", async () => {
    expect(await h.addAccountText("bkash bKash 1500")).toContain("৳1,500");
    expect(await h.setDefaultText("bkash")).toContain("bKash");
    await h.handleTransactionMessage(42, 5, "cha 15");
    expect(await Transaction.findOne({ telegramMessageId: 5 }).lean()).toMatchObject({ paymentMethod: "bkash" });
    const text = await h.openingText("cash 5000");
    expect(text).toContain("Total balance: ৳6,485");
  });

  it("budget command sets and reports utilization", async () => {
    await h.handleTransactionMessage(42, 6, "lunch 450");
    const t = await h.budgetText("food 500");
    expect(t).toContain("🟡");
    expect(t).toContain("(90%)");
    expect(await h.budgetText("nonsense 5")).toContain("Unknown category");
  });
});

describe("/categories", () => {
  it("lists every built-in keyword and the user's own words", async () => {
    const { updateProfile } = await import("@finance/core");
    await updateProfile({ categoryKeywords: { food: ["kacchi"] } }, "web");
    const t = await h.categoriesText();
    expect(t).toContain("barivara");
    expect(t).toContain("rickshaw");
    expect(t).toContain("kacchi");
    const help = await h.helpText();
    expect(help).toContain("Assalamu alaikum");
    expect(help).toContain("/balance");
    expect(help).toContain("barivara");
  });
});

describe("scheduler catch-up", () => {
  it("delivers due reports once to the registered chat", async () => {
    await h.registerChat(42);
    await Profile.collection.updateMany({}, { $set: { createdAt: new Date("2020-01-01") } });
    const send = vi.fn().mockResolvedValue({});
    await catchUp(send);
    await catchUp(send);
    expect(send).toHaveBeenCalledTimes(3); // daily + weekly + monthly, once each
    expect(send.mock.calls.every((c) => c[0] === 42)).toBe(true);
    expect(await Report.countDocuments({ deliveryStatus: "delivered" })).toBe(3);
  });

  it("sends each user their own reports, and nothing from before a user signed up", async () => {
    await Profile.collection.updateMany({}, { $set: { createdAt: new Date("2020-01-01") } });
    await h.registerChat(42);
    const late = await getOrCreateUser({ id: 9003 });
    await withUser(late._id, () => h.registerChat(9003));
    const send = vi.fn().mockResolvedValue({});
    await catchUp(send);
    expect(send.mock.calls.filter((c) => c[0] === 42)).toHaveLength(3);
    // At most today's daily report (if it's already past 22:00); never last week's or last month's.
    expect(send.mock.calls.filter((c) => c[0] === 9003).length).toBeLessThanOrEqual(1);
    expect(await withUser(late._id, () => Report.countDocuments({ reportType: { $ne: "daily" }, deliveryStatus: "delivered" }))).toBe(0);
  });
});
