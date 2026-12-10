import { describe, expect, it } from "vitest";
import { readAttributionForm } from "@/lib/bookings/attribution";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe("booking attribution survey", () => {
  it("accepts a source with partner account and trims empty text to null", () => {
    const result = readAttributionForm(form({ source: "INSTAGRAM_PARTNER", partnerAccount: " @studio ", comment: "  " }));
    expect(result.success && result.data).toEqual({ source: "INSTAGRAM_PARTNER", partnerAccount: "@studio", referrerName: null, comment: null });
  });
  it("accepts the name of a recommending friend", () => {
    const result = readAttributionForm(form({ source: "FRIENDS", referrerName: " Lena " }));
    expect(result.success && result.data).toMatchObject({ source: "FRIENDS", referrerName: "Lena" });
  });
  it("accepts free text without a selected source", () => {
    expect(readAttributionForm(form({ comment: "Über eine Kollegin" })).success).toBe(true);
  });
  it("rejects an empty answer and unknown sources", () => {
    expect(readAttributionForm(form({})).success).toBe(false);
    expect(readAttributionForm(form({ source: "TIKTOK" })).success).toBe(false);
  });
});
