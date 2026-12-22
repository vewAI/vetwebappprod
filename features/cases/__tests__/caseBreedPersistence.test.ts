import { describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/cases/route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/_lib/auth", () => ({ requireUser: auth }));
vi.mock("openai", () => ({ default: class {} }));
vi.mock("@/features/personas/services/personaImageService", () => ({ scheduleCasePersonaPortraitGeneration: vi.fn() }));
vi.mock("@/features/cases/services/caseImageService", () => ({ scheduleCaseImageGeneration: vi.fn() }));

describe("Review and Edit Cases breed persistence", () => {
  it.each([false, true])("returns breed after saving and reopening, dedicated column = %s", async hasColumn => {
    let stored: Record<string, unknown> = { id: "test", settings: { unrelated: true } };
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({
          maybeSingle: async () => ({ data: stored }),
          limit: async () => ({ data: [stored] }),
        }) }),
        update: (changes: Record<string, unknown>) => ({ eq: () => ({ select: async () => {
          if (!hasColumn && "patient_breed" in changes) {
            return { error: { message: "Unknown column patient_breed" } };
          }
          stored = { ...stored, ...changes };
          return { data: [stored] };
        } }) }),
      }),
    };
    auth.mockResolvedValue({ role: "admin", user: { id: "author" }, supabase: db });
    const url = "https://example.test/api/cases?id=test";
    for (const input of ["  Cob  ", "Thoroughbred", "", null]) {
      const response = await PUT(new Request(url, {
        method: "PUT", body: JSON.stringify({ ...stored, patient_breed: input }),
      }));
      expect(response.status).toBe(200);
      const saved = (await response.json()).data;
      const reopened = (await (await GET(new Request(url))).json())[0];
      const breed = input?.trim() || null;
      expect(saved.patient_breed ?? null).toBe(breed);
      expect(reopened.patient_breed ?? null).toBe(breed);
      expect(stored.settings).toMatchObject({ unrelated: true, patient_breed: breed });
      if (!hasColumn) expect(stored).not.toHaveProperty("patient_breed");
    }
  });
});
