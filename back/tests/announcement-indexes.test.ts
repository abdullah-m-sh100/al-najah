import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ANNOUNCEMENT_COLLECTION } from "../src/modules/announcements/announcement.constants.js";
import {
  ANNOUNCEMENT_INDEX_DEFINITIONS,
  ANNOUNCEMENT_INDEXES,
} from "../src/modules/announcements/announcement-indexes.js";
import { Announcement } from "../src/modules/announcements/models/announcement.model.js";
import { NOTIFICATION_COLLECTION } from "../src/modules/notifications/notification.constants.js";
import {
  NOTIFICATION_INDEX_DEFINITIONS,
  NOTIFICATION_INDEXES,
} from "../src/modules/notifications/notification-indexes.js";
import { Notification } from "../src/modules/notifications/models/notification.model.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!reachable)("Sprint 7 indexes on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });
  afterAll(async () => {
    await disconnectTestDatabase();
  });

  it("the Mongoose schemas build exactly the committed definitions (names, keys, uniqueness)", async () => {
    await Promise.all([Announcement.init(), Notification.init()]);
    await Promise.all([Announcement.createIndexes(), Notification.createIndexes()]);

    const check = async (collection: string, specs: readonly { name: string; key: Record<string, number>; unique?: boolean }[]) => {
      const real = await mongoose.connection.collection(collection).indexes();
      for (const spec of specs) {
        const found = real.find((i) => i.name === spec.name);
        expect(found, `${collection}.${spec.name}`).toBeDefined();
        expect(found?.key).toEqual(spec.key);
        expect(Boolean(found?.unique)).toBe(Boolean(spec.unique));
      }
      expect(real.map((i) => i.name).sort()).toEqual(["_id_", ...specs.map((s) => s.name)].sort());
    };

    await check(ANNOUNCEMENT_COLLECTION, ANNOUNCEMENT_INDEXES);
    await check(NOTIFICATION_COLLECTION, NOTIFICATION_INDEXES);
  });

  it("db:ensure-indexes previews scopes announcements and notifications", { timeout: 120_000 }, () => {
    const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
    const run = (args: string[]) =>
      spawnSync(process.execPath, [tsx, join(BACK, "src", "maintenance", "ensure-indexes.ts"), ...args], {
        cwd: BACK,
        encoding: "utf8",
        env: isolatedChildEnv(),
      });

    const resAnn = run(["--scope", "announcements", "--json"]);
    expect(resAnn.status).toBe(0);
    const annPlan = JSON.parse(resAnn.stdout);
    expect(annPlan.mode).toBe("preview");
    expect(annPlan.plan.collections.map((c: { collection: string }) => c.collection)).toEqual([ANNOUNCEMENT_COLLECTION]);

    const resNotif = run(["--scope", "notifications", "--json"]);
    expect(resNotif.status).toBe(0);
    const notifPlan = JSON.parse(resNotif.stdout);
    expect(notifPlan.mode).toBe("preview");
    expect(notifPlan.plan.collections.map((c: { collection: string }) => c.collection)).toEqual([NOTIFICATION_COLLECTION]);
  });
});
