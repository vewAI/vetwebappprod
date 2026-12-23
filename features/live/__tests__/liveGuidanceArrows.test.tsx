// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StageAdvanceHint } from "@/features/live/components/stage-advance-hint";
import { LiveControls } from "@/features/live/components/live-controls";
import { PersonaTabs } from "@/features/chat/components/PersonaTabs";
import {
  nextStageInvitationId,
  resolvePersonaCueInvitation,
  resolveStagePersonaMismatchCue,
} from "@/features/live/utils/liveGuidanceCues";
import type { Message } from "@/features/chat/models/chat";

function makeMsg(overrides: Partial<Message>): Message {
  return {
    id: overrides.id ?? "m1",
    role: overrides.role ?? "assistant",
    content: overrides.content ?? "",
    timestamp: "2026-12-23T11:30:00Z",
    stageIndex: overrides.stageIndex ?? 0,
    personaRoleKey: overrides.personaRoleKey ?? "veterinarian",
    displayRole: overrides.displayRole ?? "Tutor",
    status: "sent",
  };
}

describe("Live guidance cue detection", () => {
  const availablePersonas = [
    { roleKey: "owner", label: "OWNER", displayName: "Claire Bennett" },
    { roleKey: "veterinarian", label: "VET", displayName: "Dr. Smith" },
    { roleKey: "veterinary-nurse", label: "NURSE", displayName: "Sarah Mitchell" },
    { roleKey: "yard-manager-1", label: "YARD MANAGER", displayName: "Tom Reid" },
  ];

  it("detects affirmative invitations to Nurse, Owner, Vet, and additional personas", () => {
    expect(
      resolvePersonaCueInvitation({
        messages: [makeMsg({ id: "m-nurse", content: "Please click on the nurse to collect the bloodwork." })],
        stageIndex: 0,
        activePersonaRoleKey: "veterinarian",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-nurse:veterinary-nurse", targetRoleKey: "veterinary-nurse" });

    expect(
      resolvePersonaCueInvitation({
        messages: [makeMsg({ id: "m-sarah", content: "Go ahead and ask Sarah for the physical exam findings." })],
        stageIndex: 0,
        activePersonaRoleKey: "veterinarian",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-sarah:veterinary-nurse", targetRoleKey: "veterinary-nurse" });

    expect(
      resolvePersonaCueInvitation({
        messages: [makeMsg({ id: "m-owner", content: "Now switch to the owner and explain your diagnostic plan." })],
        stageIndex: 0,
        activePersonaRoleKey: "veterinarian",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-owner:owner", targetRoleKey: "owner" });

    expect(
      resolvePersonaCueInvitation({
        messages: [makeMsg({ id: "m-claire", content: "Go speak with Claire about the expected costs." })],
        stageIndex: 0,
        activePersonaRoleKey: "veterinarian",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-claire:owner", targetRoleKey: "owner" });

    expect(
      resolvePersonaCueInvitation({
        messages: [
          makeMsg({
            id: "m-vet",
            personaRoleKey: "veterinary-nurse",
            content: "Those results are in the panel — switch back to Dr. Smith to discuss them.",
          }),
        ],
        stageIndex: 0,
        activePersonaRoleKey: "veterinary-nurse",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-vet:veterinarian", targetRoleKey: "veterinarian" });

    expect(
      resolvePersonaCueInvitation({
        messages: [
          makeMsg({
            id: "m-yard",
            personaRoleKey: "owner",
            content: "Please talk to the yard manager about the isolation protocol.",
          }),
        ],
        stageIndex: 0,
        activePersonaRoleKey: "owner",
        availablePersonas,
      }),
    ).toEqual({ cueId: "m-yard:yard-manager-1", targetRoleKey: "yard-manager-1" });
  });

  it("ignores negated, deferred, narrative, or already-active persona mentions", () => {
    const ignored = [
      "Before we talk to the owner, let's check the vitals.",
      "Don't click on the owner yet.",
      "We will update the owner in the next stage.",
      "The owner mentioned Peggy has been coughing for three weeks.",
      "Before asking the nurse, justify which blood tests you want.",
    ];

    for (const content of ignored) {
      expect(
        resolvePersonaCueInvitation({
          messages: [makeMsg({ content })],
          stageIndex: 0,
          activePersonaRoleKey: "veterinarian",
          availablePersonas,
        }),
      ).toBeNull();
    }

    // Never cues the persona that is already active
    expect(
      resolvePersonaCueInvitation({
        messages: [makeMsg({ content: "Go ahead and talk to the owner now." })],
        stageIndex: 0,
        activePersonaRoleKey: "owner",
        availablePersonas,
      }),
    ).toBeNull();
  });

  it("cues stage persona mismatch until acknowledged", () => {
    const cue = resolveStagePersonaMismatchCue({
      stageIndex: 2,
      stagePersonaRoleKey: "owner",
      activePersonaRoleKey: "veterinary-nurse",
      visiblePersonaRoles: ["owner", "veterinary-nurse"],
      acknowledgedCueIds: new Set(),
    });
    expect(cue).toEqual({ cueId: "stage:2:owner", targetRoleKey: "owner" });

    expect(
      resolveStagePersonaMismatchCue({
        stageIndex: 2,
        stagePersonaRoleKey: "owner",
        activePersonaRoleKey: "veterinary-nurse",
        visiblePersonaRoles: ["owner", "veterinary-nurse"],
        acknowledgedCueIds: new Set(["stage:2:owner"]),
      }),
    ).toBeNull();
  });

  it("detects affirmative Next Stage invitations and ignores deferrals/negations", () => {
    const affirmative = [
      "Please click on the Next Stage button to move to the next stage.",
      "Great summary — click Next Stage whenever you are ready.",
      "We are ready to move on to the next stage now.",
      "Let's proceed to the next stage to discuss treatment.",
    ];
    for (const content of affirmative) {
      expect(nextStageInvitationId([makeMsg({ id: "ok", content })], 0)).toBe("ok");
    }

    const ignored = [
      "Before we move to the next stage, tell me your top three differentials.",
      "Don't click Next Stage yet — collect the results first.",
      "We'll review FWEC in the next stage.",
      "We are not ready for the next stage yet.",
      "Save radiography for the next stage.",
    ];
    for (const content of ignored) {
      expect(nextStageInvitationId([makeMsg({ id: "no", content })], 0)).toBeNull();
    }
  });
});

describe("Prominent ~1-inch (~96px) directional guidance arrows", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it("renders a 96px downward arrow on StageAdvanceHint and stays visible until cleared", async () => {
    vi.useFakeTimers();

    await act(async () => {
      root.render(<StageAdvanceHint visible={true} />);
    });

    const hint = container.querySelector('[data-testid="next-stage-guidance-arrow"]');
    expect(hint).toBeTruthy();
    expect(hint?.textContent).toContain("Click Next Stage");

    const svg = hint?.querySelector("svg");
    expect(svg?.getAttribute("data-guidance-direction")).toBe("down");
    expect(svg?.getAttribute("height")).toBe("96");

    // Must NOT auto-dismiss after 5 seconds while the student is still listening
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(container.querySelector('[data-testid="next-stage-guidance-arrow"]')).toBeTruthy();

    await act(async () => {
      root.render(<StageAdvanceHint visible={false} />);
    });
    expect(container.querySelector('[data-testid="next-stage-guidance-arrow"]')).toBeNull();
  });

  it("renders 96px horizontal arrows on PersonaTabs for Nurse or Owner and clears on click", async () => {
    function TabsHarness() {
      const [active, setActive] = React.useState("veterinarian");
      return (
        <PersonaTabs
          activePersona={active}
          onChange={setActive}
          cuedPersona="owner"
          extendedTabs={[
            { key: "owner", label: "OWNER" },
            { key: "veterinarian", label: "VET" },
            { key: "veterinary-nurse", label: "NURSE" },
          ]}
        />
      );
    }

    await act(async () => {
      root.render(<TabsHarness />);
    });

    const ownerArrow = container.querySelector('[data-testid="persona-tab-guidance-arrow-owner"]');
    expect(ownerArrow).toBeTruthy();
    const svg = ownerArrow?.querySelector("svg");
    expect(svg?.getAttribute("data-guidance-direction")).toBe("right");
    expect(svg?.getAttribute("width")).toBe("96");

    // Clicking OWNER activates it and clears the arrow
    const ownerTab = container.querySelector<HTMLButtonElement>('[data-testid="persona-owner"]')!;
    await act(async () => {
      ownerTab.click();
    });
    expect(container.querySelector('[data-testid="persona-tab-guidance-arrow-owner"]')).toBeNull();
  });

  it("renders 96px downward arrows in LiveControls for Nurse, Owner, and Next Stage", async () => {
    const baseProps = {
      status: "connected" as const,
      isRecording: false,
      isSpeaking: false,
      isTextMode: false,
      textInput: "",
      canAdvance: true,
      isMuted: false,
      personas: [
        { roleKey: "owner", label: "OWNER", fallbackText: "OWN", isActive: false },
        { roleKey: "veterinarian", label: "VET", fallbackText: "VET", isActive: true },
        { roleKey: "veterinary-nurse", label: "NURSE", fallbackText: "NUR", isActive: false },
      ],
      onToggleMic: vi.fn(),
      onSelectPersona: vi.fn(),
      onTextInputChange: vi.fn(),
      onSendText: vi.fn(),
      onAdvanceStage: vi.fn(),
      onEndSession: vi.fn(),
      onToggleMute: vi.fn(),
    };

    // 1. Cued Nurse
    await act(async () => {
      root.render(<LiveControls {...baseProps} showAdvanceHint={false} cuedPersonaRole="veterinary-nurse" />);
    });
    const nurseArrow = container.querySelector('[data-testid="persona-guidance-arrow-veterinary-nurse"]');
    expect(nurseArrow?.textContent).toContain("Click Nurse");
    expect(nurseArrow?.querySelector("svg")?.getAttribute("height")).toBe("96");
    expect(nurseArrow?.querySelector("svg")?.getAttribute("data-guidance-direction")).toBe("down");
    expect(container.querySelector('[data-testid="persona-guidance-arrow-owner"]')).toBeNull();
    expect(container.querySelector('[data-testid="next-stage-guidance-arrow"]')).toBeNull();

    // 2. Cued Owner
    await act(async () => {
      root.render(<LiveControls {...baseProps} showAdvanceHint={false} cuedPersonaRole="owner" />);
    });
    const ownerArrow = container.querySelector('[data-testid="persona-guidance-arrow-owner"]');
    expect(ownerArrow?.textContent).toContain("Click Owner");
    expect(ownerArrow?.querySelector("svg")?.getAttribute("height")).toBe("96");
    expect(ownerArrow?.querySelector("svg")?.getAttribute("data-guidance-direction")).toBe("down");

    // 3. Cued Next Stage
    await act(async () => {
      root.render(<LiveControls {...baseProps} showAdvanceHint={true} cuedPersonaRole={null} />);
    });
    const nextStageArrow = container.querySelector('[data-testid="next-stage-guidance-arrow"]');
    expect(nextStageArrow?.textContent).toContain("Click Next Stage");
    expect(nextStageArrow?.querySelector("svg")?.getAttribute("height")).toBe("96");
    expect(nextStageArrow?.querySelector("svg")?.getAttribute("data-guidance-direction")).toBe("down");
  });
});
