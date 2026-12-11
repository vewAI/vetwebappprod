import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildConversationContext } from "@/features/live/utils/conversationContext";
import type { Message } from "@/features/chat/models/chat";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function makeMockDb(caseRow: Record<string, unknown>) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => (table === "cases" ? { data: caseRow, error: null } : { data: null, error: null }),
          eq: () => ({
            maybeSingle: async () =>
              table === "case_stages"
                ? {
                    data: {
                      settings: {
                        stage_type: "physical",
                        allow_physical_data: true,
                        allow_diagnostic_data: false,
                      },
                      stage_prompt: "",
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
          limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
  };
}

const PHYSICAL_FINDINGS =
  "Temperature: 38.4 C\nHeart rate: 56 bpm\nRespiratory rate: 20 breaths/min\nMucous membranes: pink, CRT 2 s\nCardiovascular: regular rhythm, no murmur";

async function askFindings(body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/live/findings/route");
  const res = await POST(
    new Request("http://localhost/api/live/findings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: "case-molly",
        stageType: "physical",
        personaRoleKey: "veterinary-nurse",
        ...body,
      }),
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { items: Array<{ label: string }>; notRecorded: string[] };
}

describe("Nurse Result Panel awareness (already displayed) and over-release guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
    const db = makeMockDb({
      id: "case-molly",
      title: "Molly Penble",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: PHYSICAL_FINDINGS,
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Diarrhoea",
      settings: { selected_persona_roles: ["veterinary-nurse"] },
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
  });

  it("releases only the requested parameter when the student asks for HR after RR was already shown", async () => {
    const data = await askFindings({
      userText:
        "Can you show the respiratory rate please? Thanks. Can you show heart rate?",
      latestUserText: "Thanks. Can you show heart rate?",
      assistantText: "Heart rate is already listed in your panel.",
      revealedFindings: [
        { key: "phys:respiratory rate", label: "Respiratory rate", source: "physical" },
      ],
    });

    const labels = data.items.map((item) => item.label);
    expect(labels).toContain("Heart rate");
    // A follow-up acknowledgement must never dump the other authored rows.
    expect(labels).not.toContain("Cardiovascular");
    expect(labels).not.toContain("Mucous membranes");
  });

  it("suppresses labelled rows that only matched by vocabulary when the request names no physical parameter", async () => {
    // "cardiovascular" is a real exam vocabulary word, so it may legitimately hit;
    // a purely conversational turn must not release anything else.
    const fromConversation = await askFindings({
      userText: "Okay.",
      latestUserText: "Okay.",
      assistantText: "Cardiovascular: regular rhythm, no murmur.",
    });
    expect(fromConversation.items).toHaveLength(0);
  });

  it("does not release any physical finding for an acknowledgement turn with no named parameter", async () => {
    const data = await askFindings({
      userText: "ok, thank you, that is all, let's move on",
      latestUserText: "ok, thank you",
      assistantText: "Understood, Doctor.",
    });

    expect(data.items.map((item) => item.label)).not.toContain("Cardiovascular");
    expect(data.items.map((item) => item.label)).not.toContain("Heart rate");
  });

  it("tells the Nurse to trust only the synced panel list and to add a missing parameter instead of claiming it is there", () => {
    const ctx = buildConversationContext(
      [
        {
          id: "m1",
          role: "user",
          content: "Can you show heart rate?",
          timestamp: "2026-12-10T15:00:00Z",
          stageIndex: 1,
          personaRoleKey: "veterinary-nurse",
        },
      ] as Message[],
      {
        viewerRoleKey: "veterinary-nurse",
        revealedFindings: [{ label: "Respiratory rate", value: "14 breaths/min", source: "physical" }],
      },
    );

    expect(ctx).toContain("ALREADY DISPLAYED");
    expect(ctx).toContain("Respiratory rate");
    expect(ctx).toContain("ONLY items named in this list count as displayed");
  });

  it("keeps the Nurse prompt from claiming a parameter is displayed when the sync list does not name it", () => {
    const caseItem: Case = {
      id: "case-molly",
      title: "Molly Penble",
      description: "",
      species: "Equine",
      condition: "Diarrhoea",
      category: "Internal Medicine",
      difficulty: "Medium",
      estimatedTime: 20,
      imageUrl: "",
      physicalExamFindings: PHYSICAL_FINDINGS,
    };
    const stage: Stage = {
      id: "s2",
      title: "Physical Examination",
      description: "",
      completed: false,
      role: "veterinary-nurse",
      settings: { stage_type: "physical" },
    };

    const prompt = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "veterinary-nurse",
    }).systemInstruction;

    expect(prompt).toContain("ONLY items that appear VERBATIM in that list are already displayed");
    expect(prompt).toContain("never infer from the transcript");
  });
});
