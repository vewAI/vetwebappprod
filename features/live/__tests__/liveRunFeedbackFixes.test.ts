import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildConversationContext } from "@/features/live/utils/conversationContext";
import { buildWorkupProgressContext } from "@/features/live/utils/clinicalWorkupGuard";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import {
  hasExplicitFindingsRequestIntent,
  isRetryOrPanelFollowUp,
} from "@/features/live/utils/findingsLookupState";
import type { Stage } from "@/features/stages/types";

type BuilderCase = Parameters<typeof buildPersonaSystemInstruction>[0]["caseItem"];
type BuilderPersona = NonNullable<Parameters<typeof buildPersonaSystemInstruction>[0]["persona"]>;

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
          maybeSingle: async () =>
            table === "cases" ? { data: caseRow, error: null } : { data: null, error: null },
          eq: () => ({
            maybeSingle: async () =>
              table === "case_stages"
                ? {
                    data: {
                      settings: {
                        stage_type: "laboratory",
                        allow_physical_data: true,
                        allow_diagnostic_data: true,
                      },
                      stage_prompt: "",
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
          limit: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  };
}

describe("Live run feedback fixes: Nurse panel awareness, FWEC display, invasiveness order & Tutor non-spoiler rules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("1) includes ALREADY DISPLAYED Result Panel items in Nurse context so she knows respiratory parameters were already provided", () => {
    const ctx = buildConversationContext(
      [
        {
          id: "m1",
          role: "user",
          content: "Can I have respiratory rate and auscultation?",
          timestamp: "2026-12-10T15:00:00Z",
          stageIndex: 0,
          personaRoleKey: "veterinary-nurse",
        },
      ],
      {
        viewerRoleKey: "veterinary-nurse",
        revealedFindings: [
          { label: "Respiratory rate", value: "20 breaths/min", source: "physical" },
          {
            label: "Respiratory auscultation (at rest)",
            value: "Normal bronchovesicular sounds",
            source: "physical",
          },
        ],
      },
    );

    expect(ctx).toContain("ALREADY DISPLAYED in the student's Result Panel");
    expect(ctx).toContain("Respiratory rate");
    expect(ctx).toContain("Respiratory auscultation (at rest)");
    expect(ctx).toContain("do NOT say 'wait, I will provide them'");
  });

  it("2) recognizes 'display' requests and extracts hyphenated, concise ('0 epg'), and narrative prose FWEC without mistaking protocol lines", async () => {
    expect(isRetryOrPanelFollowUp("Please display it in the panel.")).toBe(true);
    expect(isRetryOrPanelFollowUp("Can you display the fecal count?")).toBe(true);
    expect(hasExplicitFindingsRequestIntent("Display the fecal count please.")).toBe(true);

    const { POST } = await import("@/app/api/live/findings/route");

    // (a) Hyphenated format: "FWEC - 0 epg (no strongyle eggs seen)"
    const hyphenDb = makeMockDb({
      id: "case-fwec-hyphen",
      title: "Peggy Hyphen",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 40 bpm",
      diagnostic_findings: "FWEC - 0 epg (no strongyle eggs seen)",
      details: "",
      description: "",
      condition: "Cough",
      settings: {},
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: hyphenDb,
      adminSupabase: hyphenDb,
    });
    const resHyphen = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-hyphen",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can you display the fecal count?",
          latestUserText: "Can you display the fecal count?",
        }),
      }),
    );
    const jsonHyphen = (await resHyphen.json()) as {
      items: Array<{ label: string; value: string; panelId?: string }>;
    };
    expect(jsonHyphen.items.some((i) => i.panelId === "fwec" && i.value.includes("0 epg"))).toBe(
      true,
    );

    // (b) Narrative prose sentence inside nurse instructions + Moredun link + protocol Baermann sentence
    const proseDb = makeMockDb({
      id: "case-fwec-prose",
      title: "Peggy Prose",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 40 bpm",
      diagnostic_findings: "",
      details:
        "5 Diagnostics and results\n5.1 Haematology\nWBC: 8.5 x 10^9/L\n\nConsider a Baermann test if lungworm is suspected (collect 10 g faeces).",
      description: "",
      condition: "Cough",
      settings: {
        persona_instructions: {
          "veterinary-nurse":
            "Peggy's faecal worm egg count came back negative at 0 epg (see Moredun https://moredun.org.uk/fwec).",
        },
      },
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: proseDb,
      adminSupabase: proseDb,
    });
    const resProse = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-prose",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can you display the fecal count?",
          latestUserText: "Can you display the fecal count?",
        }),
      }),
    );
    const jsonProse = (await resProse.json()) as {
      items: Array<{ label: string; value: string; panelId?: string }>;
    };
    expect(jsonProse.items.some((i) => i.panelId === "fwec" && /0 epg/i.test(i.value))).toBe(true);
    expect(jsonProse.items.every((i) => !i.value.toLowerCase().includes("moredun"))).toBe(true);

    // Protocol sentence ("collect 10 g faeces") must NOT be extracted as an authored Baermann result;
    // instead an unauthored Baermann request cleanly receives the agreed Negative normal default.
    const resBaermann = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-prose",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have the Baermann test?",
          latestUserText: "Can I have the Baermann test?",
        }),
      }),
    );
    const jsonBaermann = (await resBaermann.json()) as {
      items: Array<{ label: string; value: string; simulated?: boolean }>;
    };
    expect(jsonBaermann.items).toHaveLength(1);
    expect(jsonBaermann.items[0].value).toBe("Negative (no larvae detected)");
    expect(jsonBaermann.items[0].simulated).toBe(true);
    expect(jsonBaermann.items[0].value.toLowerCase()).not.toContain("collect");
  });

  it("3 & 4) instructs Dr. Smith that X-rays/ultrasound are less invasive than TW/BAL and forbids volunteering unrequested TW/BAL or upcoming stages", () => {
    const stages: Stage[] = [
      { id: "s1", title: "Examination and Problem List", description: "Examine Peggy", role: "veterinarian", completed: true },
      { id: "s2", title: "Initial Investigations: Haematology, Biochemistry and FWEC", description: "Bloods and FWEC", role: "veterinarian", completed: false },
      { id: "s3", title: "Tracheal Wash and BAL", description: "Airway sampling", role: "veterinarian", completed: false },
    ];
    const caseItem = {
      id: "peggy-1",
      title: "Peggy",
      species: "Equine",
      difficulty: "Medium",
      description: "Chronic cough",
      condition: "Cough",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    } as unknown as BuilderCase;

    const vet = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[1],
      stages,
      currentStageIndex: 1,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: {
        displayName: "Dr. Smith",
      } as unknown as BuilderPersona,
    });

    // Clinical invasiveness accuracy
    expect(vet.systemInstruction).toContain("CLINICAL INVASIVENESS HIERARCHY");
    expect(vet.systemInstruction).toContain(
      "NEVER state or imply that a tracheal wash or BAL is less invasive than radiographs/X-rays",
    );
    // Non-spoiler rule against volunteering TW / BAL / upcoming stages unprompted
    expect(vet.systemInstruction).toContain("DO NOT VOLUNTEER INVASIVE OR LATER-STAGE PROCEDURES");
    expect(vet.systemInstruction).toContain("INTERNAL REFERENCE ONLY; NEVER mention, name, or recommend upcoming stages");

    // Workup progress context avoids baiting literal "tracheal wash, BAL" in missing-baseline line
    const progressCtx = buildWorkupProgressContext({
      revealedFindings: [{ label: "Respiratory rate", source: "physical" }],
      currentStageIndex: 1,
      allStageTitles: stages.map((s) => s.title),
    });
    expect(progressCtx).toContain("INTERNAL ONLY — do NOT mention, preview, or recommend");
    expect(progressCtx).toContain("never name unrequested procedures yourself");
  });
});
