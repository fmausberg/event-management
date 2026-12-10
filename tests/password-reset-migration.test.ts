import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

it("enforces one token per user, unique digests, rollback and cascading deletion", async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE "User" (id TEXT PRIMARY KEY, "passwordHash" TEXT); INSERT INTO "User" VALUES (\'u1\', \'old\'), (\'u2\', \'other\');');
    await db.exec(readFileSync(new URL("../prisma/migrations/20261207120000_password_reset/migration.sql", import.meta.url), "utf8"));
    await db.exec('INSERT INTO "PasswordResetToken" VALUES (\'u1\', \'digest1\', \'a@example.com\', NOW() + INTERVAL \'1 hour\');');
    await expect(db.exec('INSERT INTO "PasswordResetToken" VALUES (\'u1\', \'digest2\', \'a@example.com\', NOW());')).rejects.toThrow();
    await expect(db.exec('INSERT INTO "PasswordResetToken" VALUES (\'u2\', \'digest1\', \'b@example.com\', NOW());')).rejects.toThrow();
    await db.exec('BEGIN; DELETE FROM "PasswordResetToken" WHERE "userId" = \'u1\'; UPDATE "User" SET "passwordHash" = \'new\' WHERE id = \'u1\'; ROLLBACK;');
    expect((await db.query('SELECT * FROM "PasswordResetToken"')).rows).toHaveLength(1);
    expect((await db.query<{ passwordHash: string }>('SELECT "passwordHash" FROM "User" WHERE id = \'u1\'')).rows[0].passwordHash).toBe("old");
    await db.exec('DELETE FROM "User" WHERE id = \'u1\';');
    expect((await db.query('SELECT * FROM "PasswordResetToken"')).rows).toHaveLength(0);
  } finally { await db.close(); }
}, 120_000);
