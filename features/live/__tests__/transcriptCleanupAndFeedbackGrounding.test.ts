import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  applyDeterministicVetAsrFixes,
  cleanupLiveTranscriptForFeedback,
  extractCaseVeterinaryGlossary,
  formatResultPanelAuditTrail,
  shouldAcceptLlmTranscriptRepair,
  type CleanupTranscriptEntry,
} from "@/features/live/services/transcriptCleanupService";
import { UNRECOGNIZED_VOICE_PLACEHOLDER } from "@/features/live/utils/transcriptLanguage";
import { getLiveFeedbackPrompt } from "@/features/role-info/db-role-info";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();
const mockGenerateGeminiText = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

vi.mock("@/app/api/_lib/gemini", () => ({
  generateGeminiText: (...args: unknown[]) => mockGenerateGeminiText(...args),
}));

describe("1. Deterministic phonetic veterinary ASR fixes", () => {
  it("fixes common equine/veterinary phonetic mis-transcriptions without altering normal prose", () => {
    expect(
      applyDeterministicVetAsrFixes("Let's do a faecal warm up egg count and bear man test please."),
    ).toBe("Let's do a faecal worm egg count and Baermann test please.");

    expect(
      applyDeterministicVetAsrFixes("Also check eff weck, eosino fills, and fibrogen."),
    ).toBe("Also check FWEC, eosinophils, and fibrinogen.");

    expect(
      applyDeterministicVetAsrFixes(
        "Could this be lung warms like dictyo caulus arn field y? Check bronchial alveolar lavage.",
      ),
    ).toBe("Could this be lungworms like Dictyocaulus arnfieldi? Check bronchoalveolar lavage.");

    expect(
      applyDeterministicVetAsrFixes(
        "Check packed sale volume, capillary refuel time, mucus membranes, and serum amyloid hey.",
      ),
    ).toBe("Check packed cell volume, capillary refill time, mucous membranes, and serum amyloid A.");

    // Untouched normal prose (including unrelated 'bear man' without test context)
    const normal = "The horse has had a mild chronic cough since autumn while sharing pasture.";
    expect(applyDeterministicVetAsrFixes(normal)).toBe(normal);
  });
});

describe("2. Case veterinary glossary extraction & Result Panel audit trail", () => {
  it("extracts binomial pathogens, acronyms, table analytes, and revealed findings cleanly", () => {
    const caseRow = {
      species: "Equine",
      condition: "Chronic cough",
      title: "Lungworm in a Horse",
      details: [
        "Co-grazed with donkeys; suspect *Dictyocaulus arnfieldi* or Strongylus vulgaris.",
        "| Parameter | Value | Reference Range |",
        "| Fibrinogen | 5.2 g/L | 1.0–4.0 g/L |",
        "| Eosinophils | 1.4 × 10⁹/L | 0.0–0.8 × 10⁹/L |",
        "Tests: FWEC, Baermann sedimentation, BAL cytology, and ivermectin therapy.",
      ].join("\n"),
    };

    const glossary = extractCaseVeterinaryGlossary(caseRow, [
      { label: "WBC", source: "diagnostic", panelTitle: "Haematology" },
      { label: "Faecal worm egg count", source: "diagnostic", panelTitle: "Faecal Worm Egg Count (FWEC)" },
    ]);

    const lower = glossary.map((t) => t.toLowerCase());
    expect(lower).toContain("haematology");
    expect(lower).toContain("wbc");
    expect(lower).toContain("fwec");
    expect(lower).toContain("bal");
    expect(lower).toContain("dictyocaulus arnfieldi");
    expect(lower).toContain("strongylus vulgaris");
    expect(lower).toContain("fibrinogen");
    expect(lower).toContain("eosinophils");
    expect(lower).toContain("ivermectin");
  });

  it("formats revealed Result Panel findings into ordered, compact grouped lines", () => {
    const audit = formatResultPanelAuditTrail([
      { label: "AST", source: "diagnostic", panelTitle: "Biochemistry" },
      { label: "Albumin", source: "diagnostic", panelTitle: "Biochemistry" },
      { label: "WBC", source: "diagnostic", panelTitle: "Haematology" },
      { label: "PCV", source: "diagnostic", panelTitle: "Haematology" },
      { label: "Heart rate", source: "physical" },
      { label: "Faecal worm egg count", source: "diagnostic", panelTitle: "Faecal Worm Egg Count (FWEC)" },
    ]);

    expect(audit).toContain("RESULT PANEL AUDIT TRAIL (GROUND TRUTH");
    expect(audit.indexOf("Physical Examination")).toBeLessThan(audit.indexOf("Haematology"));
    expect(audit.indexOf("Haematology")).toBeLessThan(audit.indexOf("Biochemistry"));
    expect(audit).toContain("Haematology (2 items: WBC, PCV)");
    expect(audit).toContain("Biochemistry (2 items: AST, Albumin)");
    expect(audit).toContain("Faecal Worm Egg Count (FWEC)");
    expect(formatResultPanelAuditTrail([])).toBe("");
  });
});

describe("3. Anti-hallucination validator & non-destructive cleanup pass", () => {
  it("accepts phonetic repairs and rejects invented expansions, speaker prefixes, or foreign noise", () => {
    expect(
      shouldAcceptLlmTranscriptRepair(
        "I suspect dicty callous infection",
        "I suspect Dictyocaulus infection",
      ),
    ).toBe(true);

    // Reject fabricated extra reasoning
    expect(
      shouldAcceptLlmTranscriptRepair(
        "Check bloods.",
        "Check haematology, biochemistry, fibrinogen, and serum amyloid A to evaluate chronic inflammatory response and rule out parasitism.",
      ),
    ).toBe(false);

    // Reject speaker labels
    expect(
      shouldAcceptLlmTranscriptRepair("Check bloods", "Student: Check bloods"),
    ).toBe(false);

    // Reject foreign hallucination output
    expect(
      shouldAcceptLlmTranscriptRepair(
        "Check fwec",
        "rutinerna kring konton skiljer inte på stora och små transaktioner",
      ),
    ).toBe(false);

    // Unrecognized turns can only receive a concise bracketed context hint, never fabricated prose
    expect(
      shouldAcceptLlmTranscriptRepair(
        UNRECOGNIZED_VOICE_PLACEHOLDER,
        "[inaudible — context suggests: Baermann test request]",
      ),
    ).toBe(true);
    expect(
      shouldAcceptLlmTranscriptRepair(
        UNRECOGNIZED_VOICE_PLACEHOLDER,
        "I would like to perform a Baermann test because of donkey exposure.",
      ),
    ).toBe(false);
  });

  it("repairs student turns non-destructively (preserving rawText & sourceIndex), never edits persona turns, and handles LLM timeout gracefully", async () => {
    const entries: CleanupTranscriptEntry[] = [
      {
        speaker: "user",
        text: "Let's request a faecal warm up egg count and look for dicty callous.",
        timestamp: 1,
        roleKey: "veterinarian",
        sourceIndex: 1,
      },
      {
        speaker: "persona",
        text: "Good thought considering Dictyocaulus arnfieldi and FWEC.",
        timestamp: 2,
        roleKey: "veterinarian",
        sourceIndex: 2,
      },
      {
        speaker: "user",
        text: "rutinerna kring konton skiljer inte på stora och små transaktioner",
        timestamp: 3,
        roleKey: "veterinarian",
        sourceIndex: 4,
      },
      {
        speaker: "persona",
        text: "Yes, running a Baermann sedimentation is the right choice here.",
        timestamp: 4,
        roleKey: "veterinarian",
        sourceIndex: 5,
      },
    ];

    const mockGen = vi.fn(async () =>
      JSON.stringify([
        { turn: 1, cleaned: "Let's request a faecal worm egg count and look for Dictyocaulus." },
        // Attempted edit on persona turn MUST be ignored
        { turn: 2, cleaned: "Should never change persona text." },
        { turn: 3, cleaned: "[inaudible — context suggests: Baermann sedimentation]" },
      ]),
    );

    const res = await cleanupLiveTranscriptForFeedback({
      entries,
      caseRow: { species: "Equine", details: "*Dictyocaulus arnfieldi*, Baermann, FWEC" },
      generateJson: mockGen,
    });

    expect(res.usedLlm).toBe(true);
    expect(res.entries[0].text).toBe("Let's request a faecal worm egg count and look for Dictyocaulus.");
    expect(res.entries[0].rawText).toBe(
      "Let's request a faecal warm up egg count and look for dicty callous.",
    );
    // Persona turn stayed completely untouched
    expect(res.entries[1].text).toBe("Good thought considering Dictyocaulus arnfieldi and FWEC.");
    expect(res.entries[2].text).toBe("[inaudible — context suggests: Baermann sedimentation]");
    expect(res.repairs.map((r) => r.sourceIndex)).toEqual([1, 4]);

    // Timeout / failure fallback still applies deterministic fixes & neutralizes Swedish noise
    const fallback = await cleanupLiveTranscriptForFeedback({
      entries,
      caseRow: { species: "Equine" },
      generateJson: async () => {
        throw new Error("timeout");
      },
    });
    expect(fallback.usedLlm).toBe(false);
    expect(fallback.entries[0].text).toContain("faecal worm egg count");
    expect(fallback.entries[2].text).toBe(UNRECOGNIZED_VOICE_PLACEHOLDER);
  });
});

describe("4. Feedback prompt raw-audio cross-checking & fair ASR tolerance", () => {
  it("instructs both Tutor-led and Owner Live feedback prompts to cross-check persona replies and Result Panel audit trail without blaming student speaking speed", () => {
    const tutorPrompt = getLiveFeedbackPrompt(
      { settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] } },
      "Turn 1 | Student: test",
      { hasTutor: true, hasNurse: true, hasOwner: false, hasLabTech: false },
    );
    const ownerPrompt = getLiveFeedbackPrompt(
      { settings: { selected_persona_roles: ["owner", "veterinary-nurse"] } },
      "Turn 1 | Student: test",
      { hasTutor: false, hasNurse: true, hasOwner: true, hasLabTech: false },
    );

    for (const prompt of [tutorPrompt, ownerPrompt]) {
      expect(prompt).toContain("RAW MICROPHONE AUDIO");
      expect(prompt).toContain("CROSS-CHECK PERSONA REPLIES");
      expect(prompt).toContain("RESULT PANEL AUDIT TRAIL");
      expect(prompt).toContain("ZERO PENALTY FOR ASR ARTIFACTS");
      expect(prompt).not.toContain("possible dictation/enunciation pattern");
    }
  });
});

describe("5. POST /api/live/translate handles Latin-script foreign hallucinations", () => {
  const prevKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key";
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" } });
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  });

  it("returns empty string for unrelated Swedish Latin-script hallucination instead of returning it verbatim", async () => {
    mockGenerateGeminiText.mockResolvedValue("UNRECOGNIZED");
    const { POST } = await import("@/app/api/live/translate/route");

    const req = new Request("http://localhost/api/live/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "rutinerna kring konton skiljer inte på stora och små transaktioner",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe("");
    // Prompt sent to Gemini must NOT tell it to return Latin script unchanged
    const sentPrompt = mockGenerateGeminiText.mock.calls[0]?.[0]?.prompt as string;
    expect(sentPrompt).not.toContain("already in Latin script, return it unchanged");
  });

  it("returns reconstructed English veterinary speech for non-Latin phonetic text", async () => {
    mockGenerateGeminiText.mockResolvedValue("Please run a faecal worm egg count.");
    const { POST } = await import("@/app/api/live/translate/route");

    const req = new Request("http://localhost/api/live/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "플리즈 런 어 피컬 웜 에그 카운트" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe("Please run a faecal worm egg count.");
  });
});
