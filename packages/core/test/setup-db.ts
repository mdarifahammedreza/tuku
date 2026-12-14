import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { __setTestUser, connectDB, disconnectDB, ensureSetup, getOrCreateUser } from "../src";

let mongod: MongoMemoryServer;
export const TEST_TELEGRAM_ID = 42;

export function useTestDB() {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri("finance-test"));
  });
  beforeEach(async () => {
    __setTestUser(undefined);
    process.env.OWNER_TELEGRAM_ID = String(TEST_TELEGRAM_ID);
    await mongoose.connection.db!.dropDatabase();
    await ensureSetup();
    // Every test runs as the owner unless it switches user with withUser().
    const owner = await getOrCreateUser({ id: TEST_TELEGRAM_ID, first_name: "Owner" });
    __setTestUser(owner._id);
  });
  afterAll(async () => {
    await disconnectDB();
    await mongod?.stop();
  });
}
