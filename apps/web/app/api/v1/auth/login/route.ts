import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { consumeLoginToken, getOwner } from "@finance/core";
import { clientIp, err, ok, rateLimit, route } from "@/lib/api";
import { SESSION_COOKIE, cookieOptions, createSession } from "@/lib/session";

const body = z.union([z.object({ token: z.string().min(1).max(200) }), z.object({ password: z.string().min(1).max(200) })]);
const digest = (s: string) => createHash("sha256").update(s).digest();

export const POST = route(async (req) => {
  if (!rateLimit(`login:${clientIp(req)}`, 5, 60_000)) return err("Too many attempts. Wait a minute.", 429);
  const input = body.parse(await req.json());
  let userId: string;
  if ("token" in input) {
    // One-time link from the bot's /login command.
    const id = await consumeLoginToken(input.token);
    if (!id) return err("This login link has expired or was already used. Send /login to the bot for a new one.", 401);
    userId = id;
  } else {
    // Owner's password sign-in.
    const expected = process.env.DASHBOARD_PASSWORD;
    if (!expected || expected.length < 10) return err("Password sign-in is not configured. Use /login in the bot.", 400);
    if (!timingSafeEqual(digest(input.password), digest(expected))) {
      console.warn(JSON.stringify({ level: "warn", service: "web", msg: "login_failed", ip: clientIp(req) }));
      return err("Wrong password", 401);
    }
    userId = (await getOwner())._id.toString();
  }
  (await cookies()).set(SESSION_COOKIE, await createSession(userId), cookieOptions);
  return ok({ loggedIn: true });
}, { public: true });
