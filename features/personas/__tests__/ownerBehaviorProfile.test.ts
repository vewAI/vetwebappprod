import { describe, expect, it } from "vitest";
import {
  compileOwnerBehaviorPrompt,
  extractCaseMentalState,
  extractOwnerBehaviorProfile,
  extractOwnerPersonality,
  hasActiveOwnerBehaviorProfile,
  resolveOwnerToneAndPacingOverrides,
  summarizeOwnerBehaviorProfile,
  type OwnerBehaviorProfile,
} from "@/features/personas/utils/ownerBehaviorProfile";

describe("ownerBehaviorProfile (two-layer personality × case mental state)", () => {
  it("returns null and inactive when metadata has no behaviour profile (legacy backward compatibility)", () => {
    expect(extractOwnerBehaviorProfile(null)).toBeNull();
    expect(extractOwnerBehaviorProfile({})).toBeNull();
    expect(extractOwnerBehaviorProfile({ voiceId: "shimmer", sex: "female" })).toBeNull();
    expect(hasActiveOwnerBehaviorProfile(null)).toBe(false);
    expect(compileOwnerBehaviorPrompt(null)).toBeNull();
    expect(resolveOwnerToneAndPacingOverrides(null)).toBeNull();
  });

  it("extracts and normalizes both Layer 1 personality and Layer 2 mental state from JSONB metadata", () => {
    const metadata = {
      ownerPersonality: {
        animalDomain: "farm",
        relationshipOrientation: "commercial-pragmatic",
        communicationStyle: "analytical-data",
        traitTendencies: ["control-detail", "stoic-detached", "anxious-prone"], // capped at 2
        healthLiteracy: "experienced-keeper",
        backgroundNote: "Dairy producer running 200 cows; loves animals but watches margins closely.",
      },
      caseMentalState: {
        mentalState: "calm-receptive",
        intensity: "subtle",
        situationalPressures: ["Tight finances / cost worry"],
        unspokenWorry: "Milk prices dropped last month.",
        deescalationCue: "Clear cost-benefit numbers.",
      },
    };

    const personality = extractOwnerPersonality(metadata);
    const mentalState = extractCaseMentalState(metadata);
    const combined = extractOwnerBehaviorProfile(metadata);

    expect(personality?.animalDomain).toBe("farm");
    expect(personality?.traitTendencies).toEqual(["control-detail", "stoic-detached"]);
    expect(mentalState?.mentalState).toBe("calm-receptive");
    expect(hasActiveOwnerBehaviorProfile(combined)).toBe(true);

    const badges = summarizeOwnerBehaviorProfile(combined);
    expect(badges).toContain("Farm / Production");
    expect(badges).toContain("Commercial / Financial-Pragmatic");
    expect(badges).toContain("Analytical & Data-Oriented");
    expect(badges).toContain("State: Calm & Receptive (subtle)");
  });

  it("compiles contrasting prompts when the SAME owner personality is placed in a calm chronic case vs an acute emergency", () => {
    const sharedPersonality: OwnerBehaviorProfile["personality"] = {
      animalDomain: "equine",
      relationshipOrientation: "companion-bonded",
      communicationStyle: "warm-chatty",
      traitTendencies: ["anxious-prone"],
      healthLiteracy: "layperson",
    };

    const chronicCasePrompt = compileOwnerBehaviorPrompt(
      {
        personality: sharedPersonality,
        mentalState: {
          mentalState: "calm-receptive",
          intensity: "subtle",
        },
      },
      { mode: "live" },
    );

    const emergencyCasePrompt = compileOwnerBehaviorPrompt(
      {
        personality: sharedPersonality,
        mentalState: {
          mentalState: "panicking-acute",
          intensity: "heightened",
          unspokenWorry: "Terrified of losing the horse after a hard personal year.",
        },
      },
      { mode: "live" },
    );

    expect(chronicCasePrompt).toContain("LAYER 1 — ENDURING PERSONALITY");
    expect(chronicCasePrompt).toContain("calm, grounded, and receptive");
    expect(emergencyCasePrompt).toContain("LAYER 1 — ENDURING PERSONALITY");
    expect(emergencyCasePrompt).toContain("acutely distressed and panicking");
    expect(emergencyCasePrompt).toContain("Terrified of losing the horse");
    // Both must keep everyday non-caricature + trust-responsive de-escalation rules
    expect(emergencyCasePrompt).toContain("NOT a caricature or psychiatric patient");
    expect(emergencyCasePrompt).toContain("Trust-responsive de-escalation");
  });

  it("never emits forbidden fabrication keywords that would trip chat route sanitization", () => {
    const fullProfile: OwnerBehaviorProfile = {
      personality: {
        animalDomain: "exotic",
        relationshipOrientation: "exotic-specialist",
        communicationStyle: "direct-questioning",
        traitTendencies: ["guarded-skeptical", "emotionally-reactive"],
        healthLiteracy: "internet-researched",
      },
      mentalState: {
        mentalState: "frustrated-defensive",
        intensity: "moderate",
        situationalPressures: ["Read conflicting advice online or at the yard"],
      },
    };
    const compiled = compileOwnerBehaviorPrompt(fullProfile, { mode: "chat" }) ?? "";
    expect(compiled).not.toMatch(/(?:invent|guess|fabricat|plausibl)/i);
  });

  it("adapts voice tone and pacing overrides cleanly for warm-chatty vs quiet-reserved owners", () => {
    const chattyOverrides = resolveOwnerToneAndPacingOverrides({
      personality: { communicationStyle: "warm-chatty" },
      mentalState: { mentalState: "calm-receptive" },
    });
    expect(chattyOverrides?.voiceToneRule).toContain("calm, natural, grounded");
    expect(chattyOverrides?.pacingRule).toContain("2-4 sentences");

    const reservedOverrides = resolveOwnerToneAndPacingOverrides({
      personality: { communicationStyle: "quiet-reserved" },
      mentalState: { mentalState: "stoic-guarded" },
    });
    expect(reservedOverrides?.pacingRule).toContain("1-2 sentences");
    expect(reservedOverrides?.volunteeringRule).toContain("open up gradually");
  });
});
