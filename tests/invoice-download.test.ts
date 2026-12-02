// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InvoiceDownload } from "@/components/invoice-download";
const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
it("labels first issuance and subsequent downloads and explains disabled bookings", () => {
  act(() => root.render(createElement(InvoiceDownload, { companySlug: "demo", bookingId: "booking", issued: false })));
  expect(host.textContent).toContain("Rechnung erstellen und herunterladen");
  act(() => root.render(createElement(InvoiceDownload, { companySlug: "demo", bookingId: "booking", issued: true })));
  expect(host.textContent).toContain("Rechnung erneut herunterladen");
  act(() => root.render(createElement(InvoiceDownload, { companySlug: "demo", bookingId: "booking", issued: false, unavailableReason: "Kein Preissnapshot vorhanden." })));
  expect(host.querySelector("button")!.disabled).toBe(true);
  expect(host.textContent).toContain("Kein Preissnapshot vorhanden.");
});
it("posts for issuance and presents safe server errors without navigation", async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ message: "Ausstellerdaten fehlen." }) });
  vi.stubGlobal("fetch", fetch);
  act(() => root.render(createElement(InvoiceDownload, { companySlug: "demo", bookingId: "booking", issued: false })));
  await act(async () => host.querySelector("button")!.click());
  expect(fetch).toHaveBeenCalledWith("/company/demo/bookings/booking/invoice", { method: "POST" });
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("Ausstellerdaten fehlen.");
  expect(host.querySelector("button")!.disabled).toBe(false);
});
