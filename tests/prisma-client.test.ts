import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { createClient, createAdapter, createAuditedClient } = vi.hoisted(() => ({ createClient: vi.fn(), createAdapter: vi.fn(), createAuditedClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@prisma/client", () => ({ PrismaClient: class { constructor() { createClient(); } } }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class { constructor(options: unknown) { createAdapter(options); } } }));
vi.mock("@/lib/audit/client", () => ({ createAuditedClient }));
vi.mock("@/lib/audit/login", () => ({ appendLoginAudit: vi.fn() }));

const globals = globalThis as unknown as { auditBasePrisma?: unknown };
beforeEach(() => {
  delete globals.auditBasePrisma;
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  createAuditedClient.mockImplementation((base: unknown) => ({ audited: base }));
});
afterEach(() => { delete globals.auditBasePrisma; vi.unstubAllEnvs(); });

it("constructs lazily, wraps the client in the audit facade and reuses the development pool across module reloads", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/example");
  const firstModule = await import("@/lib/db/prisma");
  expect(createClient).not.toHaveBeenCalled();
  const firstClient = firstModule.getPrisma();
  expect(firstModule.getPrisma()).toBe(firstClient);
  expect(firstClient).toEqual({ audited: globals.auditBasePrisma });
  vi.resetModules();
  const secondModule = await import("@/lib/db/prisma");
  const secondClient = secondModule.getPrisma() as unknown as { audited: unknown };
  expect(secondClient.audited).toBe(globals.auditBasePrisma);
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(createAuditedClient).toHaveBeenCalledTimes(2);
  expect(createAdapter).toHaveBeenCalledWith({ connectionString: "postgresql://localhost/example" });
});

it("requires DATABASE_URL only when accessing the client", async () => {
  vi.stubEnv("DATABASE_URL", "");
  const { getPrisma } = await import("@/lib/db/prisma");
  expect(() => getPrisma()).toThrow("DATABASE_URL is required");
  expect(createClient).not.toHaveBeenCalled();
  expect(createAuditedClient).not.toHaveBeenCalled();
});
