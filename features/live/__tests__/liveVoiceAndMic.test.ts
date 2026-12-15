import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  simulatePhysicalNormalFinding,
  simulateValueFromReferenceRange,
} from "@/features/live/services/normalRangeSimulator";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

const mockSendRealtimeInput = vi.fn();
const mockClose = vi.fn();
const mockLiveConnect = vi.fn();

vi.mock("@google/genai/web", () => ({
  Modality: { AUDIO: "AUDIO" },
  EndSensitivity: {
    END_SENSITIVITY_LOW: "END_SENSITIVITY_LOW",
    END_SENSITIVITY_HIGH: "END_SENSITIVITY_HIGH",
  },
  GoogleGenAI: class {
    live = {
      connect: (...args: unknown[]) => mockLiveConnect(...args),
    };
  },
}));

import {
  DEFAULT_LIVE_SILENCE_DURATION_MS,
  GeminiLiveService,
  LIVE_PREFIX_PADDING_MS,
  TUTOR_SILENCE_DURATION_MS,
  getSilenceDurationForRole,
} from "@/features/live/services/geminiLiveService";

describe("Live voice VAD, audioStreamEnd, prompt patience & species normal simulator", () => {
  beforeEach(() => {
    mockSendRealtimeInput.mockReset();
    mockClose.mockReset();
    mockLiveConnect.mockReset();
    mockLiveConnect.mockResolvedValue({
      sendRealtimeInput: mockSendRealtimeInput,
      sendClientContent: vi.fn(),
      close: mockClose,
    });
  });

  it("preserves the speaker on a stage update and still changes roles on a real handoff", async () => {
    const sendClientContent = vi.fn();
    mockLiveConnect.mockResolvedValueOnce({ sendClientContent, close: mockClose });
    const service = new GeminiLiveService({ onEvent: vi.fn() });
    await service.connect("ephemeral-token", "Owner", "Aoede");
    service.sendSystemInstruction("New stage", true);
    service.sendSystemInstruction("Manager", false);
    const [stage, handoff] = sendClientContent.mock.calls.map(([msg]) => msg.turns[0].parts[0].text);
    expect(stage).toContain("same voice and accent");
    expect(stage).not.toContain("Adopt this new persona");
    expect(handoff).toContain("Adopt this new persona");
    service.disconnect();
  });

  it("assigns a longer thinking-pause silence window to the Veterinary Tutor than clinical/owner personas", () => {
    expect(getSilenceDurationForRole("veterinarian")).toBe(TUTOR_SILENCE_DURATION_MS);
    expect(getSilenceDurationForRole("veterinarian-tutor")).toBe(TUTOR_SILENCE_DURATION_MS);
    expect(getSilenceDurationForRole("veterinary-nurse")).toBe(DEFAULT_LIVE_SILENCE_DURATION_MS);
    expect(getSilenceDurationForRole("owner")).toBe(DEFAULT_LIVE_SILENCE_DURATION_MS);
    expect(TUTOR_SILENCE_DURATION_MS).toBeGreaterThan(DEFAULT_LIVE_SILENCE_DURATION_MS);
    expect(TUTOR_SILENCE_DURATION_MS).toBeGreaterThanOrEqual(2500);
  });

  it("configures low end-of-speech sensitivity, silenceDurationMs, and preserves DISCLAIMER_SUPPRESSION on connect", async () => {
    const service = new GeminiLiveService({ onEvent: vi.fn() });
    await service.connect("ephemeral-token", "Base prompt", "Charon", {
      silenceDurationMs: TUTOR_SILENCE_DURATION_MS,
    });

    expect(mockLiveConnect).toHaveBeenCalledTimes(1);
    const callArg = mockLiveConnect.mock.calls[0][0];
    expect(callArg.config.realtimeInputConfig).toEqual({
      automaticActivityDetection: {
        disabled: false,
        endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
        prefixPaddingMs: LIVE_PREFIX_PADDING_MS,
        silenceDurationMs: TUTOR_SILENCE_DURATION_MS,
      },
    });
    expect(callArg.config.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);

    service.sendAudioStreamEnd();
    expect(mockSendRealtimeInput).toHaveBeenCalledWith({ audioStreamEnd: true });
  });

  it("instructs the Veterinary Tutor to wait for complete sentences while keeping DISCLAIMER_SUPPRESSION", () => {
    const sampleCase: Case = {
      id: "case-tutor",
      title: "Coughing Horse",
      description: "Equine respiratory case",
      species: "Equine",
      condition: "Lungworm",
      category: "Equine",
      difficulty: "Medium",
      estimatedTime: 45,
      imageUrl: "",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    };
    const stage: Stage = {
      id: "s1",
      title: "History and examination",
      description: "Discuss findings",
      completed: false,
      role: "veterinarian",
      settings: { stage_type: "history" },
    };

    const tutorPrompt = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    });
    expect(tutorPrompt.systemInstruction).toContain("WAIT FOR COMPLETE SENTENCES");
    expect(tutorPrompt.systemInstruction).toContain("DISCLAIMER SUPPRESSION (ABSOLUTE, HIGHEST PRIORITY)");
  });

  it("samples realistic deterministic values strictly inside species-specific reference ranges", () => {
    const equineHr = simulatePhysicalNormalFinding({
      canonKey: "heart_rate",
      caseId: "case-abc",
      speciesKey: "equine",
      vitalReferenceRanges: { "Heart Rate": "28–44 bpm (adult), 60–80 bpm (foal)" },
    });
    expect(equineHr).not.toBeNull();
    const eqVal = Number(equineHr!.value.match(/^\d+/)?.[0]);
    expect(eqVal).toBeGreaterThanOrEqual(28);
    expect(eqVal).toBeLessThanOrEqual(44);

    const canineHr = simulatePhysicalNormalFinding({
      canonKey: "heart_rate",
      caseId: "case-abc",
      speciesKey: "canine",
      vitalReferenceRanges: { "Heart Rate": "70–120 bpm" },
    });
    expect(canineHr).not.toBeNull();
    const dogVal = Number(canineHr!.value.match(/^\d+/)?.[0]);
    expect(dogVal).toBeGreaterThanOrEqual(70);
    expect(dogVal).toBeLessThanOrEqual(120);

    // Special range shapes
    expect(simulateValueFromReferenceRange("< 2 seconds", "s1")).toBe("< 2 seconds");
    expect(simulateValueFromReferenceRange("Pink, moist", "s1")).toBe("Pink, moist");
    expect(simulateValueFromReferenceRange("> 95%", "s1")).toMatch(/^9[6-9]% \(ref > 95%\)$/);
    expect(simulateValueFromReferenceRange("1–9 scale, ideal 5–6", "s1")).toMatch(/^[56]\/9 \(ref /);
  });

  it("refuses to invent species-specific numeric vitals when no species reference range is provided", () => {
    const unknownHr = simulatePhysicalNormalFinding({
      canonKey: "heart_rate",
      caseId: "case-unknown",
      speciesKey: null,
      vitalReferenceRanges: null,
    });
    expect(unknownHr).toBeNull();
  });
});
