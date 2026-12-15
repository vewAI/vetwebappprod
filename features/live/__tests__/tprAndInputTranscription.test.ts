// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mergeUserInputTranscription } from "@/features/live/utils/filterLiveResponse";
import { parseRequestedKeys, PHYS_SYNONYMS } from "@/features/chat/services/physFinder";
import { useGeminiLive, type UseGeminiLiveResult } from "@/features/live/hooks/useGeminiLive";
import type { PersonaInstruction } from "@/features/live/types";

function mountUseGeminiLive(stageIndex = 0) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const state: { current: UseGeminiLiveResult | null } = { current: null };
  function Harness() {
    state.current = useGeminiLive(stageIndex);
    return null;
  }
  act(() => {
    root.render(React.createElement(Harness));
  });
  return {
    get current(): UseGeminiLiveResult {
      if (!state.current) throw new Error("Hook did not mount");
      return state.current;
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

type LiveEventHandler = (event: { type: string; data?: unknown }) => void;
let capturedOnEvent: LiveEventHandler | null = null;

vi.mock("@/features/live/services/geminiLiveService", () => ({
  getSilenceDurationForRole: () => 900,
  GeminiLiveService: class MockGeminiLiveService {
    isConnected = true;
    constructor(opts: { onEvent: LiveEventHandler }) {
      capturedOnEvent = opts.onEvent;
    }
    async connect() {
      capturedOnEvent?.({ type: "connected" });
    }
    disconnect() {}
    sendAudio() {}
    sendAudioStreamEnd() {}
    sendText() {}
    sendSystemInstruction() {}
    sendConversationContext() {}
    sendPacingUpdate() {}
    interrupt() {}
  },
}));

function makeMockDb(caseRow: Record<string, unknown>, stagePrompt = "") {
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
                        stage_type: "physical",
                        allow_physical_data: true,
                        allow_diagnostic_data: false,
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

const NURSE_PERSONA: PersonaInstruction = {
  roleKey: "veterinary-nurse",
  displayName: "Sarah (Equine Nurse)",
  voiceName: "Aoede",
  systemInstruction: "Provide requested results in the panel.",
};

describe("TPR & exam shorthand parsing, inputTranscription merging, and multi-item Result Panel sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnEvent = null;
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("merges cumulative prefixes, incremental word deltas, sub-word suffixes, punctuation, and final revisions", () => {
    // Cumulative prefix growth
    expect(mergeUserInputTranscription("Can I have", "Can I have TPR and CRT")).toBe(
      "Can I have TPR and CRT",
    );

    // Incremental word/phrase delta chunks (native-audio streaming format)
    let acc = "";
    for (const chunk of ["Can I have ", "TPR", ",", " mucous membranes, ", "and lymph nodes"]) {
      acc = mergeUserInputTranscription(acc, chunk, false);
    }
    expect(acc).toBe("Can I have TPR, mucous membranes, and lymph nodes");

    // Sub-word suffix delta without leading whitespace
    expect(mergeUserInputTranscription("Thoracic auscult", "ation", false)).toBe(
      "Thoracic auscultation",
    );

    // Do NOT fuse two distinct short clinical acronyms
    expect(mergeUserInputTranscription("TPR", "crt", false)).toBe("TPR crt");

    // Final revision (`finished: true`) correcting ASR phrasing sharing the opening words
    expect(
      mergeUserInputTranscription("can i check tea pr", "Can I check TPR", true),
    ).toBe("Can I check TPR");
  });

  it("parses TPR, spoken exam shorthands, and ASR variants while keeping bare 'vitals' contract intact", () => {
    // Existing parse_groups.test.ts invariant
    expect(parseRequestedKeys("vitals").canonical.slice().sort()).toEqual([
      "blood_pressure",
      "heart_rate",
      "respiratory_rate",
      "temperature",
    ]);

    // TPR returns temperature, heart_rate, pulse, respiratory_rate (no implicit BP)
    const tpr = parseRequestedKeys("TPR").canonical;
    expect(tpr).toEqual(
      expect.arrayContaining(["temperature", "heart_rate", "pulse", "respiratory_rate"]),
    );
    expect(tpr).not.toContain("blood_pressure");

    // Punctuated T.P.R. + ASR variants + verb phrasing + no rectal palpation leak on rectal temp
    const multi = parseRequestedKeys(
      "T.P.R., mucus membranes, c r t, listen to the chest, dental, bowel sounds, rectal temperature, and digital pulses",
    ).canonical;
    expect(multi).toEqual(
      expect.arrayContaining([
        "temperature",
        "heart_rate",
        "pulse",
        "respiratory_rate",
        "mucous_membranes",
        "capillary_refill_time",
        "thoracic_auscultation",
        "oral",
        "gut_sounds",
        "digital_pulse",
      ]),
    );
    expect(multi).not.toContain("rectal_palpation");

    // `blood_pressure` exists in PHYS_SYNONYMS so allowedPhysKeys keeps it; bare `auscultation`
    // is parsed cleanly and expanded in /api/live/findings without polluting specific labels.
    expect(PHYS_SYNONYMS.blood_pressure).toBeDefined();
    expect(parseRequestedKeys("auscultation").canonical).toContain("auscultation");
  });

  it("accumulates incremental inputTranscription chunks and late post-audio tail packets without accepting echo or mic-off audio", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T12:00:00.000Z"));

    const hook = mountUseGeminiLive(0);
    const result = hook;

    await act(async () => {
      await result.current.connect("fake-token", NURSE_PERSONA);
    });
    expect(capturedOnEvent).toBeTypeOf("function");

    // 1. Incremental delta chunks while speaking
    act(() => {
      capturedOnEvent?.({ type: "inputTranscription", data: { text: "Can I have ", finished: false } });
      capturedOnEvent?.({ type: "inputTranscription", data: { text: "TPR", finished: false } });
      capturedOnEvent?.({ type: "inputTranscription", data: { text: ",", finished: false } });
    });

    // 2. Nurse starts speaking "Added." immediately (~250ms later) and finishes turn
    act(() => {
      vi.advanceTimersByTime(250);
      capturedOnEvent?.({ type: "audioReceived", data: new ArrayBuffer(16) });
      capturedOnEvent?.({ type: "textReceived", data: "Added." });
    });

    // 3. TTS echo ("Added.") during early playback must be rejected without wiping user speech
    act(() => {
      vi.advanceTimersByTime(100);
      capturedOnEvent?.({ type: "inputTranscription", data: { text: "Added.", finished: true } });
    });

    // 4. Late-arriving tail chunk (400ms after audioReceived) arrives within the 2s grace window
    act(() => {
      vi.advanceTimersByTime(300);
      capturedOnEvent?.({
        type: "inputTranscription",
        data: { text: " mucous membranes, CRT,", finished: false },
      });
      capturedOnEvent?.({ type: "turnComplete" });
    });

    // 5. Final tail chunk arrives 200ms after turnComplete (after assistant "Added." was appended)
    act(() => {
      vi.advanceTimersByTime(200);
      capturedOnEvent?.({
        type: "inputTranscription",
        data: { text: " and lymph nodes?", finished: true },
      });
    });

    const userMsgs = result.current.messages.filter((m) => m.role === "user");
    const assistantMsgs = result.current.messages.filter((m) => m.role === "assistant");
    expect(userMsgs).toHaveLength(1);
    expect(userMsgs[0].content).toBe("Can I have TPR, mucous membranes, CRT, and lymph nodes?");
    expect(assistantMsgs).toHaveLength(1);
    expect(assistantMsgs[0].content).toBe("Added.");
    // Chronological order preserved: student request remains BEFORE nurse reply
    expect(result.current.messages[0].role).toBe("user");
    expect(result.current.messages[1].role).toBe("assistant");

    // 6. Outside the 2s grace window while nurse is still playing audio, non-final pickup is dropped
    act(() => {
      capturedOnEvent?.({ type: "audioReceived", data: new ArrayBuffer(16) });
      vi.advanceTimersByTime(2600);
      capturedOnEvent?.({
        type: "inputTranscription",
        data: { text: "background speaker noise", finished: false },
      });
    });
    expect(result.current.messages.filter((m) => m.role === "user")).toHaveLength(1);

    // 7. Strict mic-off guard blocks inputTranscription immediately
    act(() => {
      capturedOnEvent?.({ type: "turnComplete" });
      result.current.setMicInputEnabled(false);
      capturedOnEvent?.({
        type: "inputTranscription",
        data: { text: "should be ignored while muted", finished: true },
      });
    });
    expect(result.current.messages.filter((m) => m.role === "user")).toHaveLength(1);
    hook.unmount();
  });

  it("POST /api/live/findings returns authored HR plus simulated TPR and all extra listed parameters (no isGroupVitals skip)", async () => {
    const db = makeMockDb({
      id: "case-tpr-1",
      species: "Equine",
      title: "Equine Respiratory Case",
      description: "Adult horse with chronic cough.",
      condition: "Equine asthma",
      details: "",
      physical_exam_findings: "Heart rate: 44 bpm",
      diagnostic_findings: "",
      settings: {},
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const { POST } = await import("@/app/api/live/findings/route");
    const req = new Request("http://localhost/api/live/findings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: "case-tpr-1",
        stageId: "st-1",
        stageIndex: 0,
        stageType: "physical",
        personaRoleKey: "veterinary-nurse",
        userText: "Can I have TPR, mucous membranes, CRT, lymph nodes, gut sounds, and auscultation?",
        latestUserText: "Can I have TPR, mucous membranes, CRT, lymph nodes, gut sounds, and auscultation?",
        assistantText: "Added.",
      }),
    });

    const res = await POST(req as unknown as import("next/server").NextRequest);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      items: Array<{ label: string; value: string; source: string }>;
    };
    const labels = json.items.map((i) => i.label.toLowerCase());

    // Authored heart rate preserved
    const hr = json.items.find((i) => i.label.toLowerCase().includes("heart rate"));
    expect(hr?.value).toContain("44");

    // TPR vitals + every extra listed parameter simulated without mutual exclusion
    expect(labels.some((l) => l.includes("temperature"))).toBe(true);
    expect(labels.some((l) => l.includes("pulse"))).toBe(true);
    expect(labels.some((l) => l.includes("respiratory rate"))).toBe(true);
    expect(labels.some((l) => l.includes("mucous membrane"))).toBe(true);
    expect(labels.some((l) => l.includes("capillary refill"))).toBe(true);
    expect(labels.some((l) => l.includes("lymph node"))).toBe(true);
    expect(labels.some((l) => l.includes("abdomen") || l.includes("gi") || l.includes("gut"))).toBe(
      true,
    );
    expect(labels.some((l) => l.includes("respiratory auscultation"))).toBe(true);
    expect(labels.some((l) => l.includes("cardiac auscultation"))).toBe(true);
    // Blood pressure NOT emitted unless explicitly asked
    expect(labels.some((l) => l.includes("blood pressure"))).toBe(false);
  });

  it("still simulates later-requested parameters when an earlier turn in accumulated userText said 'full physical exam' or 'vitals'", async () => {
    const db = makeMockDb({
      id: "case-tpr-2",
      species: "Equine",
      title: "Equine Exam Case",
      description: "Adult horse routine workup.",
      condition: "Asthma",
      details: "",
      physical_exam_findings: "Temperature: 38.1 °C",
      diagnostic_findings: "",
      settings: {},
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const { POST } = await import("@/app/api/live/findings/route");
    const req = new Request("http://localhost/api/live/findings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: "case-tpr-2",
        stageId: "st-1",
        stageIndex: 0,
        stageType: "physical",
        personaRoleKey: "veterinary-nurse",
        userText: "Can I get a full physical exam and vitals?, sinus percussion and digital pulses",
        latestUserText: "sinus percussion and digital pulses",
        assistantText: "Added to the panel.",
      }),
    });

    const res = await POST(req as unknown as import("next/server").NextRequest);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      items: Array<{ label: string; value: string; source: string }>;
    };
    const labels = json.items.map((i) => i.label.toLowerCase());

    expect(labels.some((l) => l.includes("sinus percussion"))).toBe(true);
    expect(labels.some((l) => l.includes("digital pulse"))).toBe(true);
    expect(labels.some((l) => l.includes("heart rate"))).toBe(true);
    expect(labels.some((l) => l.includes("temperature"))).toBe(true);
  });
});
