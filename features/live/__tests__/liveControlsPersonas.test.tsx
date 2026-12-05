import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LiveControls } from "@/features/live/components/live-controls";
import { PersonaHeader } from "@/features/live/components/persona-header";
import { normalizeSpeciesKey } from "@/features/cases/services/caseCompletion";
import { resolveLivePersonaRoleKey } from "@/features/live/utils/resolveLivePersonaRoleKey";
import { resolveEffectiveStagePersonaRole } from "@/features/live/utils/resolveLivePersonas";
import { applySpecializedNurse } from "@/features/personas/services/nurseSpecializationService";
import type { SupabaseClient } from "@supabase/supabase-js";

describe("LiveControls persona switcher", () => {
  it("renders both VET (Tutor) and NURSE buttons around the microphone when Owner is omitted", () => {
    const html = renderToStaticMarkup(
      <LiveControls
        status="connected"
        isRecording={false}
        isSpeaking={false}
        isTextMode={false}
        textInput=""
        canAdvance={false}
        isMuted={false}
        showAdvanceHint={false}
        personas={[
          {
            roleKey: "veterinarian",
            label: "VET",
            fallbackText: "VET",
            isActive: true,
          },
          {
            roleKey: "veterinary-nurse",
            label: "NURSE",
            fallbackText: "NUR",
            isActive: false,
          },
        ]}
        onToggleMic={vi.fn()}
        onSelectPersona={vi.fn()}
        onTextInputChange={vi.fn()}
        onSendText={vi.fn()}
        onAdvanceStage={vi.fn()}
        onEndSession={vi.fn()}
        onToggleMute={vi.fn()}
      />,
    );

    expect(html).toContain('data-persona="veterinarian"');
    expect(html).toContain('data-persona="veterinary-nurse"');
    expect(html).not.toContain('data-persona="owner"');
    expect(html).toContain("You are talking to VET");
    expect(html).toContain('data-testid="switch-callout-veterinary-nurse"');
    expect(html).toContain("Click to talk to nurse");
    expect(html).not.toContain('data-testid="switch-callout-veterinarian"');

    const nurseActiveHtml = renderToStaticMarkup(
      <LiveControls
        status="connected"
        isRecording={false}
        isSpeaking={false}
        isTextMode={false}
        textInput=""
        canAdvance={false}
        isMuted={false}
        showAdvanceHint={false}
        personas={[
          {
            roleKey: "veterinarian",
            label: "VET",
            fallbackText: "VET",
            isActive: false,
          },
          {
            roleKey: "veterinary-nurse",
            label: "NURSE",
            fallbackText: "NUR",
            isActive: true,
          },
        ]}
        onToggleMic={vi.fn()}
        onSelectPersona={vi.fn()}
        onTextInputChange={vi.fn()}
        onSendText={vi.fn()}
        onAdvanceStage={vi.fn()}
        onEndSession={vi.fn()}
        onToggleMute={vi.fn()}
      />,
    );
    expect(nurseActiveHtml).toContain('data-testid="switch-callout-veterinarian"');
    expect(nurseActiveHtml).toContain("Click to talk to vet");
    expect(nurseActiveHtml).not.toContain('data-testid="switch-callout-veterinary-nurse"');
  });
});

describe("applySpecializedNurse species mismatch repair", () => {
  it("replaces a wrong-species manual nurse (e.g. Isabella Chen / canine) with the Equine nurse (Sarah Mitchell)", async () => {
    const upsertedRows: Record<string, unknown>[] = [];

    const mockSupabase = {
      from: (table: string) => {
        if (table === "nurse_specializations") {
          return {
            select: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "spec-equine",
                      species_key: "equine",
                      display_name: "Sarah Mitchell",
                      image_url: "https://example.com/sarah.png",
                      sex: "female",
                      voice_id: "nova",
                      behavior_prompt: "Equine veterinary nurse.",
                      skills: [],
                      lab_reference_ranges: {},
                      vital_reference_ranges: {},
                      common_pathologies: [],
                      metadata: {},
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "case_personas") {
          return {
            select: (cols: string) => {
              if (cols.includes("generated_by")) {
                return {
                  eq: () => ({
                    eq: () => ({
                      maybeSingle: async () => ({
                        data: {
                          id: "old-nurse",
                          generated_by: "manual",
                          display_name: "Isabella Chen",
                          metadata: {
                            nurseSpecialization: { speciesKey: "canine", displayName: "Isabella Chen" },
                          },
                        },
                        error: null,
                      }),
                    }),
                  }),
                };
              }
              return {
                eq: async () => ({ data: [], error: null }),
              };
            },
            upsert: async (row: Record<string, unknown>) => {
              upsertedRows.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    await applySpecializedNurse(mockSupabase, "coughing-horse", "Equine");

    expect(upsertedRows).toHaveLength(1);
    expect(upsertedRows[0].display_name).toBe("Sarah Mitchell");
    expect(upsertedRows[0].role_key).toBe("veterinary-nurse");
  });
});

describe("Tutor-first opening on Tutor + Nurse cases", () => {
  it("honors explicit veterinarian personaRoleKey even on physical/diagnostic stage types", () => {
    const role = resolveLivePersonaRoleKey({
      id: "stage-1",
      title: "Physical Examination & Reasoning",
      description: "Discuss findings with tutor.",
      role: "Dr. Aaron Smith",
      personaRoleKey: "veterinarian",
      completed: false,
      settings: { stage_type: "physical", allow_physical: true, allow_diagnostics: true },
    });
    expect(role).toBe("veterinarian");
  });

  it("opens Stage 1 on veterinarian (Aaron) for Tutor + Nurse cases even if Stage 1 defaults to nurse", () => {
    const effective = resolveEffectiveStagePersonaRole(
      "veterinary-nurse",
      ["veterinarian", "veterinary-nurse"],
      { isFirstStage: true },
    );
    expect(effective).toBe("veterinarian");
  });

  it("opens Stage 1 on veterinarian when selectedPersonaRoles is not yet mirrored but directory omits owner", () => {
    const effective = resolveEffectiveStagePersonaRole("veterinary-nurse", undefined, {
      isFirstStage: true,
      personaDirectoryKeys: ["veterinarian", "veterinary-nurse"],
    });
    expect(effective).toBe("veterinarian");
  });

  it("renders Veterinary Tutor role label in PersonaHeader for veterinarian personas", () => {
    const html = renderToStaticMarkup(
      <PersonaHeader
        persona={{
          roleKey: "veterinarian",
          displayName: "Dr. Aaron Smith",
          voiceName: "Puck",
          systemInstruction: "Tutor prompt",
        }}
        stageTitle="Clinical Discussion"
        isSpeaking={false}
      />,
    );
    expect(html).toContain("Dr. Aaron Smith");
    expect(html).toContain("Veterinary Tutor");
  });
});

describe("normalizeSpeciesKey word-boundary matching", () => {
  it("does not misclassify clinical words like symptom, medication, or catarrhal as feline", () => {
    expect(
      normalizeSpeciesKey("Chronic cough symptoms with mucopurulent catarrhal discharge and medication history"),
    ).toBeNull();
    expect(normalizeSpeciesKey("Indication for bronchoalveolar lavage and auscultation")).toBeNull();
  });

  it("recognizes equine breeds and types cleanly as equine", () => {
    expect(normalizeSpeciesKey("Warmblood")).toBe("equine");
    expect(normalizeSpeciesKey("Coughing Irish Cob")).toBe("equine");
    expect(normalizeSpeciesKey("Thoroughbred")).toBe("equine");
    expect(normalizeSpeciesKey("Welsh Pony")).toBe("equine");
  });
});
