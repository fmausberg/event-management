import { expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

it("enforces invoice uniqueness, atomic counter rollback and UPDATE/DELETE/TRUNCATE protection in PostgreSQL", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "Company" (id TEXT PRIMARY KEY); CREATE TABLE "Booking" (id TEXT PRIMARY KEY);
      CREATE TYPE "TaxRuleSource" AS ENUM ('COMPANY_SMALL_BUSINESS', 'EVENT_OVERRIDE', 'SERIES_OVERRIDE', 'COMPANY_COUNTRY_RULE');
      INSERT INTO "Company" VALUES ('company'); INSERT INTO "Booking" VALUES ('booking'), ('second');`);
    await db.exec(readFileSync("prisma/migrations/20261130120000_booking_invoices/migration.sql", "utf8"));
    const columns = await db.query<{ column_name: string; is_nullable: string; data_type: string }>(`SELECT column_name, is_nullable, data_type FROM information_schema.columns WHERE table_name = 'Invoice' ORDER BY ordinal_position`);
    const special: Record<string, unknown> = { id: "invoice", companyId: "company", bookingId: "booking", invoiceNumber: "RE-17-1", sequenceNumber: 1, status: "ISSUED", quantity: 1, rendererVersion: 1, calculationVersion: 1, taxCalculationVersion: 1, currency: "EUR", taxCountryCode: "DE", taxSource: "COMPANY_SMALL_BUSINESS", issuerIsSmallBusiness: true };
    const values = columns.rows.map(c => c.column_name in special ? special[c.column_name] : c.is_nullable === "YES" ? null : c.data_type === "timestamp without time zone" ? new Date("2026-11-30T12:00Z") : ["integer", "numeric"].includes(c.data_type) ? 0 : "Snapshot");
    const insert = `INSERT INTO "Invoice" (${columns.rows.map(c => `"${c.column_name}"`).join(",")}) VALUES (${values.map((_, i) => `$${i + 1}`).join(",")})`;
    await db.query(insert, values);
    for (const sql of [`UPDATE "Invoice" SET "issuerName" = 'changed'`, `DELETE FROM "Invoice"`, `TRUNCATE "Invoice"`])
      await expect(db.exec(sql)).rejects.toThrow("append-only");
    const clone = [...values]; clone[0] = "another";
    await expect(db.query(insert, clone)).rejects.toThrow(); // same booking
    const bookIndex = columns.rows.findIndex(c => c.column_name === "bookingId"); clone[bookIndex] = "second";
    await expect(db.query(insert, clone)).rejects.toThrow(); // same company/number
    const sequenceIndex = columns.rows.findIndex(c => c.column_name === "sequenceNumber");
    clone[sequenceIndex] = 2;
    await expect(db.query(insert, clone)).rejects.toThrow(); // invoiceNumber independently unique
    clone[sequenceIndex] = 1;
    clone[columns.rows.findIndex(c => c.column_name === "invoiceNumber")] = "RE-17-2";
    await expect(db.query(insert, clone)).rejects.toThrow(); // sequenceNumber independently unique
    await db.exec(`INSERT INTO "InvoiceCounter" VALUES ('company', 1);`);
    await db.exec(`BEGIN; UPDATE "InvoiceCounter" SET "lastNumber" = "lastNumber" + 1; ROLLBACK;`);
    expect((await db.query<{ lastNumber: number }>('SELECT "lastNumber" FROM "InvoiceCounter"')).rows[0].lastNumber).toBe(1);
    expect((await db.query('SELECT * FROM "Invoice"')).rows).toHaveLength(1);
    await db.exec(readFileSync("prisma/migrations/20261130150000_invoice_xml/migration.sql", "utf8"));
    expect((await db.query('SELECT * FROM "Invoice"')).rows[0]).not.toHaveProperty("rendererVersion");
    await db.query('INSERT INTO "InvoiceXml" ("invoiceId", content, sha256, profile, "formatVersion") VALUES ($1,$2,$3,$4,$5)', ["invoice", "<original/>", "a".repeat(64), "MINIMUM", "ZUGFeRD 2.5.2 / Factur-X 1.09.2"]);
    for (const sql of [`UPDATE "InvoiceXml" SET content = '<changed/>'`, `DELETE FROM "InvoiceXml"`, `TRUNCATE "InvoiceXml"`])
      await expect(db.exec(sql)).rejects.toThrow("append-only");
    await db.exec(readFileSync("prisma/migrations/20261130160000_invoice_annual_counters/migration.sql", "utf8"));
    const previous = (await db.query<Record<string, unknown>>('SELECT * FROM "Invoice"')).rows[0];
    expect(previous).toMatchObject({ invoiceYear: 2026, invoiceNumber: "RE-17-1", sequenceNumber: 1 });
    expect((await db.query('SELECT * FROM "InvoiceCounter"')).rows).toEqual([{ companyId: "company", invoiceYear: 2026, lastNumber: 1 }]);
    const allocate = async (companyId: string, year: number) => (await db.query<{ lastNumber: number }>(
      'INSERT INTO "InvoiceCounter" ("companyId", "invoiceYear", "lastNumber") VALUES ($1, $2, 1) ON CONFLICT ("companyId", "invoiceYear") DO UPDATE SET "lastNumber" = "InvoiceCounter"."lastNumber" + 1 RETURNING "lastNumber"', [companyId, year],
    )).rows[0].lastNumber;
    expect(await allocate("company", 2026)).toBe(2);
    expect(await allocate("company", 2027)).toBe(1);
    expect(await allocate("company", 2027)).toBe(2);
    await db.exec(`INSERT INTO "Company" VALUES ('other');`);
    expect(await allocate("other", 2027)).toBe(1);
    const nextYear = { ...previous, id: "next-year", bookingId: "second", invoiceNumber: "RE-EP-2027-000001", invoiceYear: 2027, issuedAt: new Date("2026-12-31T23:00:00Z") };
    const keys = Object.keys(nextYear);
    await db.query(`INSERT INTO "Invoice" (${keys.map(key => `"${key}"`).join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(nextYear));
    expect((await db.query('SELECT * FROM "Invoice"')).rows).toHaveLength(2);
  } finally { await db.close(); }
}, 120_000);
