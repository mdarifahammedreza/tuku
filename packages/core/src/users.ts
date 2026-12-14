// User directory (not user-scoped): Telegram signup, owner/admin, blocking, dashboard login links.
import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import { LoginToken, User } from "./models";
import { asSystem, currentUserId, withUser } from "./scope";
import { ensureUserData } from "./service";

/** The owner's Telegram id: OWNER_TELEGRAM_ID, else the first TELEGRAM_ALLOWED_USER_IDS entry. */
export function ownerTelegramId(): number | undefined {
  const raw = process.env.OWNER_TELEGRAM_ID || (process.env.TELEGRAM_ALLOWED_USER_IDS ?? "").split(",")[0];
  const n = Number(raw?.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

const ready = new Set<string>();

/** Finds or signs up a Telegram user, and makes sure they have starter accounts. */
export async function getOrCreateUser(tg: { id: number; first_name?: string; username?: string }) {
  const res: any = await asSystem(() =>
    User.findOneAndUpdate(
      { telegramId: tg.id },
      {
        $set: { firstName: tg.first_name?.slice(0, 100), username: tg.username?.slice(0, 100), lastSeenAt: new Date() },
        $setOnInsert: { telegramId: tg.id, role: tg.id === ownerTelegramId() ? "admin" : "user" },
      },
      { upsert: true, returnDocument: "after", includeResultMetadata: true },
    ).lean(),
  );
  const user = res.value;
  const id = user!._id.toString();
  if (!res.lastErrorObject?.updatedExisting || !ready.has(id)) {
    await withUser(user!._id, ensureUserData);
    ready.add(id);
  }
  return user!;
}

export async function getUser(id: string | Types.ObjectId) {
  return asSystem(() => User.findById(id).lean());
}

/** The owner's user record (MCP and password login act as this user). Created on first use. */
export async function getOwner() {
  const tid = ownerTelegramId();
  if (tid) return getOrCreateUser({ id: tid });
  const admin = await asSystem(() => User.findOne({ role: "admin" }).sort({ createdAt: 1 }).lean());
  if (!admin) throw new Error("Set OWNER_TELEGRAM_ID (your Telegram user id)");
  return admin;
}

export async function listUsers() {
  return asSystem(() => User.find().sort({ createdAt: 1 }).lean());
}

export async function setUserBlocked(telegramId: number, blocked: boolean) {
  return asSystem(() => User.findOneAndUpdate({ telegramId, role: { $ne: "admin" } }, { $set: { blocked } }, { returnDocument: "after" }).lean());
}

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export const LOGIN_LINK_MINUTES = 15;

/** One-time dashboard login token for a user (only its hash is stored). */
export async function createLoginToken(userId: string | Types.ObjectId) {
  const token = randomBytes(32).toString("base64url");
  await asSystem(() => LoginToken.create({ tokenHash: hash(token), userId, expiresAt: new Date(Date.now() + LOGIN_LINK_MINUTES * 60_000) }));
  return token;
}

/** Uses up a login token. Returns the user id, or null if unknown, expired or already used. */
export async function consumeLoginToken(token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const t = await asSystem(() => LoginToken.findOneAndDelete({ tokenHash: hash(token), expiresAt: { $gt: new Date() } }).lean());
  if (!t) return null;
  const user = await getUser(t.userId);
  return user && !user.blocked ? user._id.toString() : null;
}

/**
 * Automatic Claude API analysis costs money per call, so by default only the owner/admins get it.
 * Set AI_FOR_ALL=true to give it to every user.
 */
export async function aiAllowedForCurrentUser() {
  if (process.env.AI_FOR_ALL === "true") return true;
  const user = await getUser(currentUserId());
  return user?.role === "admin";
}
