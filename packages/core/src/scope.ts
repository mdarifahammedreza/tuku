// Per-user data isolation. Every per-user model gets a `userId` field, and every query,
// aggregate and write on it is filtered/stamped with the user of the current async context.
// Fail-closed: touching a scoped model with no user in context throws (unless asSystem()).
import { AsyncLocalStorage } from "node:async_hooks";
import { Schema, Types } from "mongoose";

type Scope = { userId?: Types.ObjectId; system?: boolean };
// One shared store per process: bundlers (Next.js) can load this module more than once, while
// mongoose.models is global, so a model's hooks may come from a different copy than withUser().
const g = globalThis as unknown as { __financeScope?: AsyncLocalStorage<Scope> };
const als = (g.__financeScope ??= new AsyncLocalStorage<Scope>());
let testUser: Types.ObjectId | undefined;

const oid = (id: string | Types.ObjectId) => (id instanceof Types.ObjectId ? id : new Types.ObjectId(String(id)));

// fn's result is awaited inside the context on purpose: Mongoose queries are lazy and only run
// when awaited, so returning an un-awaited Query would execute it outside the scope.

/** Runs fn with every scoped query limited to this user's data. */
export function withUser<T>(userId: string | Types.ObjectId, fn: () => T): Promise<Awaited<T>> {
  return als.run({ userId: oid(userId) }, async (): Promise<Awaited<T>> => await fn());
}

/** Binds the rest of the current async flow to a user (for long-lived single-user processes like the MCP stdio server). */
export function enterUser(userId: string | Types.ObjectId) {
  als.enterWith({ userId: oid(userId) });
}

/** Runs fn without user filtering (index creation, scheduler fan-out, migrations). */
export function asSystem<T>(fn: () => T): Promise<Awaited<T>> {
  return als.run({ system: true }, async (): Promise<Awaited<T>> => await fn());
}

/** Test helper: default user when no context is set. Never call in production code. */
export function __setTestUser(userId: string | Types.ObjectId | undefined) {
  testUser = userId === undefined ? undefined : oid(userId);
}

export function currentUserId(): Types.ObjectId {
  const u = als.getStore()?.userId ?? testUser;
  if (!u) throw new Error("No user in context");
  return u;
}

/** The user to filter by, or null in system scope. Throws if there is no context at all. */
function scopeUser(model: string): Types.ObjectId | null {
  const s = als.getStore();
  if (s?.userId) return s.userId;
  if (s?.system) return null;
  if (testUser) return testUser;
  throw new Error(`Unscoped access to ${model}: no user in context`);
}

const QUERY_OPS = [
  "find", "findOne", "countDocuments", "distinct", "updateOne", "updateMany", "replaceOne",
  "deleteOne", "deleteMany", "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace",
] as const;

export function userScoped(schema: Schema) {
  schema.add({ userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true } });

  schema.pre(QUERY_OPS as any, function (this: any) {
    const u = scopeUser(this.model?.modelName ?? "model");
    if (u) this.where({ userId: u });
  });

  schema.pre("aggregate", function (this: any) {
    const u = scopeUser(this._model?.modelName ?? "model");
    if (u) this.pipeline().unshift({ $match: { userId: u } });
  });

  schema.pre("validate", function (this: any) {
    const u = scopeUser((this.constructor as any).modelName ?? "model");
    if (!u) return;
    if (!this.userId) this.userId = u;
    else if (!u.equals(this.userId)) throw new Error("Cross-user write blocked");
  });

  schema.pre("insertMany", function (this: any, docs: any[]) {
    const u = scopeUser(this.modelName ?? "model");
    if (!u) return;
    for (const d of Array.isArray(docs) ? docs : [docs]) {
      if (!d.userId) d.userId = u;
      else if (!u.equals(d.userId)) throw new Error("Cross-user write blocked");
    }
  });
}
