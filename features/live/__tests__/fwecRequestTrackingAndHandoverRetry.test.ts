import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  buildClinicalLookupQueries,
  classifyFindingsResponseAction,
  extractDeclarativeNurseRelayText,
  hasExplicitFindingsRequestIntent,
  isRetryOrPanelFollowUp,
  shouldSkipFindingsLookup,
} from "@/features/live/utils/findingsLookupState";
import {
  buildNurseHandoverAnnouncementTrigger,
  extractPendingVetRequestQuery,
} from "@/features/live/utils/nurseHandover";
import type { Message } from "@/features/chat/models/chat";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function makePeggyLikeCase() {
  return {
    id: "case-peggy-repro",
    title: "Peggy — Chronic Coughing Horse",
    species: "equine",
    difficulty: "Medium",
    condition: "Dictyocaulus arnfieldi / parasitic bronchitis",
    description: "Adult mare with chronic cough sharing pasture with donkeys.",
    physical_exam_findings: "Heart rate: 40 bpm\nRespiratory rate: 20 breaths/min\nTemperature: 38.0 °C",
    diagnostic_findings: "",
    details: "",
    settings: {
      selected_persona_roles: ["veterinarian", "veterinary-nurse"],
      persona_instructions: {
        "veterinary-nurse": [
          "Tone: concise, never ask questions or interpret results.",
          "",
          "FWEC:",
          "Result: Negative (no parasite ova observed)",
          "",
          "Baermann:",
          "Result: Positive — Dictyocaulus arnfieldi L1 larvae seen",
          "",
          "Cytology:",
          "Result: Marked eosinophilic airway inflammation (42% eosinophils)",
          "",
          "Bacterial Culture:",
          "Result: No significant aerobic bacterial growth",
        ].join("\n"),
      },
    },
  };
}

function makeMockDb(caseRow: Record<string, unknown>, stagePrompt = "", allowDiag = true) {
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
                        stage_type: allowDiag ? "laboratory" : "physical",
                        allow_physical_data: true,
                        allow_diagnostic_data: allowDiag,
                      },
                      stage_prompt: stagePrompt,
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

async function callFindings(body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/live/findings/route");
  const res = await POST(
    new Request("http://localhost/api/live/findings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    items: Array<{
      key: string;
      label: string;
      value: string;
      category?: string;
      panelId?: string;
      panelTitle?: string;
      source: "physical" | "diagnostic";
    }>;
    notRecorded: string[];
    blockedByStage: string[];
    heldForWorkup: Array<{ key: string; label: string }>;
  };
}

describe("Peggy FWEC request tracking, Tutor->Nurse handover retry, separation & unrequested guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
    const db = makeMockDb(makePeggyLikeCase());
    mockRequireUser.mockResolvedValue({
      user: { id: "u-peggy" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });
  });

  const bloodStage = {
    caseId: "case-peggy-repro", stageId: "blood", stageType: "laboratory", stageIndex: 1,
    allStageTitles: ["History", "Haematology and biochemistry", "Faecal worm egg count", "Baermann"],
    personaRoleKey: "veterinary-nurse", enforceWorkupOrder: true,
  };

  it("holds a named FWEC at the bloodwork handover and releases it at its own stage", async () => {
    const query = "Haematology, biochemistry and FWEC";
    const early = await callFindings({ ...bloodStage, userText: query, latestUserText: query, isTutorHandover: true });
    expect(early.items.some(item => item.panelId === "haematology")).toBe(true);
    expect(early.items.some(item => item.panelId === "biochemistry")).toBe(true);
    expect(JSON.stringify(early.items)).not.toMatch(/fwec|egg count|parasite ova|epg/i);
    expect(early.blockedByStage.join(" ")).toContain("FWEC");
    expect(early.notRecorded.join(" ")).not.toMatch(/fwec|worm egg/i);
    const later = await callFindings({ ...bloodStage, stageId: "eggs", stageIndex: 2, userText: "FWEC" });
    expect(later.items.map(item => item.panelId)).toEqual(["fwec"]);
    expect(later.items[0].value).toContain("Negative");
  });

  it("does not create a simulated count when the FWEC is reserved for later", async () => {
    const db = makeMockDb({ ...makePeggyLikeCase(), settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] } });
    mockRequireUser.mockResolvedValue({ user: { id: "u" }, role: "student", supabase: db, adminSupabase: db });
    const early = await callFindings({ ...bloodStage, userText: "FWEC", isToolCall: true });
    expect(early.items).toEqual([]);
    expect(early.blockedByStage.join(" ")).toContain("FWEC");
    expect(early.notRecorded).toEqual([]);
  });

  it("blocks an exact nurse report ID before the FWEC stage", async () => {
    const row = makePeggyLikeCase();
    const db = makeMockDb({ ...row, settings: { ...row.settings, structured_findings: [
      { id: "eggs", title: "FWEC", content: "Result: 150 epg" },
    ] } });
    mockRequireUser.mockResolvedValue({ user: { id: "u" }, role: "student", supabase: db, adminSupabase: db });
    const lookup = { ...bloodStage, userText: "FWEC", isToolCall: true, requestedReportIds: ["eggs"] };
    const early = await callFindings(lookup);
    expect(early.items).toEqual([]);
    expect(early.blockedByStage.join(" ")).toContain("FWEC");
    const current = await callFindings({ ...lookup, stageIndex: 2, stageId: "eggs" });
    expect(current.items.map(item => item.value)).toEqual(["150 epg"]);
  });

  it("1) direct FWEC request keeps separate 'Result:' headings intact and isolates FWEC, Baermann, cytology, and culture", async () => {
    const fwec = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the FWEC please?",
      latestUserText: "Can I have the FWEC please?",
    });
    expect(fwec.items).toHaveLength(1);
    expect(fwec.items[0].value).toContain("Negative");
    expect(fwec.items[0].panelId).toBe("fwec");

    const baermann = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the Baermann test please?",
      latestUserText: "Can I have the Baermann test please?",
    });
    expect(baermann.items).toHaveLength(1);
    expect(baermann.items[0].value).toContain("Dictyocaulus arnfieldi");

    const cytology = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the cytology please?",
      latestUserText: "Can I have the cytology please?",
    });
    expect(cytology.items).toHaveLength(1);
    expect(cytology.items[0].value).toContain("eosinophilic");

    const culture = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the bacterial culture please?",
      latestUserText: "Can I have the bacterial culture please?",
    });
    expect(culture.items).toHaveLength(1);
    expect(culture.items[0].value).toContain("No significant aerobic bacterial growth");
  });

  it("2) Tutor-to-Nurse handover releases only agreed FWEC (ignoring negated Baermann/culture) and never falsely announces empty release", async () => {
    const messages: Message[] = [
      {
        id: "m1",
        role: "user",
        content: "I want to request an FWEC, rather than a Baermann or bacterial culture right now.",
        timestamp: "2026-12-06T12:00:00Z",
        stageIndex: 1,
        personaRoleKey: "veterinarian",
      },
      {
        id: "m2",
        role: "assistant",
        content: "Good plan. Go ahead and ask the nurse for the FWEC now.",
        timestamp: "2026-12-06T12:00:05Z",
        stageIndex: 1,
        personaRoleKey: "veterinarian",
      },
    ];

    const { query, consumedMessageIds } = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 1,
      alreadyHandedOverIds: new Set(),
    });
    expect(consumedMessageIds).toEqual(["m1"]);
    expect(query.toLowerCase()).toContain("fwec");
    expect(query.toLowerCase()).not.toContain("baermann");
    expect(query.toLowerCase()).not.toContain("culture");

    // Empty release produces NO handover confirmation trigger
    expect(
      buildNurseHandoverAnnouncementTrigger({
        tutorDisplayName: "Dr. Aaron",
        releasedItems: [],
        heldItems: [],
      }),
    ).toBeNull();

    const handoverRes = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      isTutorHandover: true,
      userText: query,
      latestUserText: query,
    });
    expect(handoverRes.items).toHaveLength(1);
    expect(handoverRes.items[0].panelId).toBe("fwec");
    expect(handoverRes.items[0].value).toContain("Negative");

    const trigger = buildNurseHandoverAnnouncementTrigger({
      tutorDisplayName: "Dr. Aaron",
      releasedItems: handoverRes.items,
      heldItems: [],
    });
    expect(trigger).toContain("As discussed with Dr. Aaron");
    expect(trigger).toContain("Faecal Worm Egg Count");
  });

  it("3) retry without repeating test name ('check again') carries forward same-stage Tutor handover FWEC cleanly", async () => {
    const stageClinicalMsgs = [{ id: "n1", content: "Could you check again? It is not showing." }];
    expect(isRetryOrPanelFollowUp(stageClinicalMsgs[0].content)).toBe(true);

    // Previously dropped whenever hasWorkupOverrides was false!
    const { userText, latestUserText, carriedHandoverQuery } = buildClinicalLookupQueries({
      stageClinicalMsgs,
      latestBurst: [stageClinicalMsgs[0].content],
      stageHandoverQuery: "FWEC",
      isRetryOrRelay: true,
      hasWorkupOverrides: false,
    });
    expect(carriedHandoverQuery).toBe("FWEC");
    expect(userText).toContain("FWEC");
    expect(latestUserText).toBe(stageClinicalMsgs[0].content);

    // Non-retry ordinary turn without overrides must NOT inject handover query again
    const ordinary = buildClinicalLookupQueries({
      stageClinicalMsgs: [{ id: "n2", content: "Thank you." }],
      latestBurst: ["Thank you."],
      stageHandoverQuery: "FWEC",
      isRetryOrRelay: false,
      hasWorkupOverrides: false,
    });
    expect(ordinary.carriedHandoverQuery).toBe("");

    const retryRes = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText,
      latestUserText,
      assistantText: "Checking that for you now.",
    });
    expect(retryRes.items).toHaveLength(1);
    expect(retryRes.items[0].panelId).toBe("fwec");
    expect(retryRes.items[0].value).toContain("Negative");
  });

  it("4) in-flight lookup finishing after another transcript update preserves valid same-stage results while rejecting cross-stage and corrected turns", () => {
    // Ordinary Nurse / Tutor reply keeps identical signature -> skip without resetting timer or bumping reqSeq
    expect(
      shouldSkipFindingsLookup({
        signature: "1||n1:Can I have FWEC?|",
        completedSignature: "1|||",
        inFlightSignature: "1||n1:Can I have FWEC?|",
      }),
    ).toBe(true);

    // Earlier lookup (reqSeq=1) finishing AFTER student appended "Thanks" (reqSeq=2) in same stage -> merge_items_only
    expect(
      classifyFindingsResponseAction({
        reqSeq: 1,
        latestReqSeq: 2,
        requestCaseId: "case-peggy-repro",
        currentCaseId: "case-peggy-repro",
        requestStageIndex: 1,
        currentStageIndex: 1,
        snapshotLastMsg: { id: "n1", content: "Can I have FWEC?" },
        currentStageClinicalMsgs: [
          { id: "n1", content: "Can I have FWEC?" },
          { id: "n2", content: "Thanks!" },
        ],
      }),
    ).toBe("merge_items_only");

    // Earlier lookup finishing AFTER same utterance cumulatively extended -> merge_items_only
    expect(
      classifyFindingsResponseAction({
        reqSeq: 1,
        latestReqSeq: 2,
        requestCaseId: "case-peggy-repro",
        currentCaseId: "case-peggy-repro",
        requestStageIndex: 1,
        currentStageIndex: 1,
        snapshotLastMsg: { id: "n1", content: "Can I have FWEC" },
        currentStageClinicalMsgs: [
          { id: "n1", content: "Can I have FWEC and haematology" },
        ],
      }),
    ).toBe("merge_items_only");

    // Stale lookup from a previous stage -> discard
    expect(
      classifyFindingsResponseAction({
        reqSeq: 1,
        latestReqSeq: 1,
        requestCaseId: "case-peggy-repro",
        currentCaseId: "case-peggy-repro",
        requestStageIndex: 0,
        currentStageIndex: 1,
        snapshotLastMsg: { id: "n1", content: "Can I have TPR?" },
        currentStageClinicalMsgs: [{ id: "n1", content: "Can I have TPR?" }],
      }),
    ).toBe("discard");

    // Stale lookup whose triggering turn was rewritten/corrected in place -> discard
    expect(
      classifyFindingsResponseAction({
        reqSeq: 1,
        latestReqSeq: 2,
        requestCaseId: "case-peggy-repro",
        currentCaseId: "case-peggy-repro",
        requestStageIndex: 1,
        currentStageIndex: 1,
        snapshotLastMsg: { id: "n1", content: "Can I have FWEC" },
        currentStageClinicalMsgs: [
          { id: "n1", content: "Can I have bacterial culture" },
        ],
      }),
    ).toBe("discard");

    // Latest lookup in same case & stage -> apply_all
    expect(
      classifyFindingsResponseAction({
        reqSeq: 2,
        latestReqSeq: 2,
        requestCaseId: "case-peggy-repro",
        currentCaseId: "case-peggy-repro",
        requestStageIndex: 1,
        currentStageIndex: 1,
        snapshotLastMsg: { id: "n1", content: "Can I have FWEC?" },
        currentStageClinicalMsgs: [{ id: "n1", content: "Can I have FWEC?" }],
      }),
    ).toBe("apply_all");
  });

  it("5) first-request ASR-mangled FWEC recovers authored FWEC from declarative Nurse confirmation without leaking questions, refusals, or greetings", async () => {
    expect(hasExplicitFindingsRequestIntent("Can I have the eff wake please?")).toBe(true);
    expect(hasExplicitFindingsRequestIntent("Hello Sarah, good morning.")).toBe(false);
    expect(hasExplicitFindingsRequestIntent("Thank you.")).toBe(false);
    expect(hasExplicitFindingsRequestIntent("What tests do you have available?")).toBe(false);

    // Sentence filtering strips questions and refusal sentences
    const cleaned = extractDeclarativeNurseRelayText({
      assistantText:
        "I have added the faecal worm egg count (negative) to the panel. Baermann is not available. Would you like cytology?",
      refusalOrGreetingRe: /\bnot\s+available\b/i,
      requireReleaseSignal: true,
    });
    expect(cleaned).toContain("faecal worm egg count");
    expect(cleaned).not.toContain("Baermann");
    expect(cleaned).not.toContain("cytology");

    // Even AFTER bloodwork was already requested earlier in the stage, a mangled first FWEC request recovers FWEC only
    const mangledFirst = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the eff wake please?",
      latestUserText: "Can I have the eff wake please?",
      assistantText:
        "I have added the faecal worm egg count (negative) to the Result Panel. Baermann is not available. Would you like bacterial culture?",
    });
    expect(mangledFirst.items).toHaveLength(1);
    expect(mangledFirst.items[0].panelId).toBe("fwec");

    // Multi-turn: even after cytology was already collected in Turn 1, a mangled FWEC request
    // in Turn 2 still triggers first-request recovery based on latestUserText (not activeQuery).
    const mangledSecondTurn = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-2",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have cytology?, Can I have the eff wake please?",
      latestUserText: "Can I have the eff wake please?",
      assistantText: "I have added the faecal worm egg count (negative) to the Result Panel.",
    });
    expect(mangledSecondTurn.items.some((i) => i.panelId === "fwec")).toBe(true);
    expect(mangledSecondTurn.items.some((i) => i.value.includes("eosinophilic"))).toBe(true);
    expect(mangledSecondTurn.items.some((i) => i.value.includes("Dictyocaulus"))).toBe(false);
    expect(mangledSecondTurn.items.some((i) => i.value.includes("aerobic bacterial"))).toBe(false);

    // Unrequested greetings / acknowledgements / availability inquiries MUST return ZERO items even if Nurse mentions FWEC
    for (const nonRequest of [
      "Hello Sarah, good morning.",
      "Thanks, got it.",
      "What tests do you have available?",
    ]) {
      const res = await callFindings({
        caseId: "case-peggy-repro",
        stageId: "st-2",
        stageType: "laboratory",
        personaRoleKey: "veterinary-nurse",
        userText: nonRequest,
        latestUserText: nonRequest,
        assistantText:
          "Good morning Doctor. The faecal worm egg count is negative and Baermann is positive.",
      });
      expect(res.items).toEqual([]);
    }

    // Physical-only stage still blocks FWEC even on explicit mangled request + Nurse slip
    const physOnlyDb = makeMockDb(makePeggyLikeCase(), "", false);
    mockRequireUser.mockResolvedValue({
      user: { id: "u-peggy" },
      role: "student",
      supabase: physOnlyDb,
      adminSupabase: physOnlyDb,
    });
    const blocked = await callFindings({
      caseId: "case-peggy-repro",
      stageId: "st-1",
      stageType: "physical",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the eff wake please?",
      latestUserText: "Can I have the eff wake please?",
      assistantText: "I have added the faecal worm egg count (negative) to the Result Panel.",
    });
    expect(blocked.items).toEqual([]);
  });
});
