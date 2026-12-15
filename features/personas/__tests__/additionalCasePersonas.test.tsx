import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildAdditionalPersonaRoleKey,
  CasePersonaSelector,
  type CustomCasePersonaConfig,
  type SelectableCasePersonaRole,
} from "@/features/personas/components/CasePersonaSelector";
import type { PersonaConfig } from "@/features/personas/components/PersonaEditor";
import { PERSONA_CLASSES } from "@/features/personas/models/personaClass";
import { ensureCasePersonas } from "@/features/personas/services/casePersonaPersistence";
import { buildPersonaDirectoryMap } from "@/features/chat/hooks/usePersonaDirectory";
import {
  getLivePersonaUiMeta,
  resolveEffectiveStagePersonaRole,
  resolveVisibleLivePersonaRoles,
} from "@/features/live/utils/resolveLivePersonas";
import { resolveLivePersonaRoleKey } from "@/features/live/utils/resolveLivePersonaRoleKey";
import { LiveControls } from "@/features/live/components/live-controls";
import { PersonaHeader } from "@/features/live/components/persona-header";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

const MOCK_GLOBAL_PERSONAS = [
  {
    id: "gp-yard-sarah",
    role_key: "producer-sarah-jenkins",
    display_name: "Sarah Jenkins",
    status: "ready",
    prompt: null,
    image_url: "https://example.com/sarah-yard.png",
    behavior_prompt: "Yard manager of Willow Brook Stables; manages 24 livery horses and quarantine boxes.",
    generated_by: "manual",
    metadata: {
      isCustomPersona: true,
      personaClass: "producer",
      sex: "female",
      voiceId: "alice",
    },
  },
  {
    id: "gp-yard-tom",
    role_key: "producer-tom-harris",
    display_name: "Tom Harris",
    status: "ready",
    prompt: null,
    image_url: null,
    behavior_prompt: "Stud farm manager overseeing broodmares and yearlings.",
    generated_by: "manual",
    metadata: {
      isCustomPersona: true,
      personaClass: "producer",
      sex: "male",
      voiceId: "george",
    },
  },
  {
    id: "gp-prof-evans",
    role_key: "professor-dr-evans",
    display_name: "Prof. Claire Evans",
    status: "ready",
    prompt: null,
    image_url: null,
    behavior_prompt: "Equine internal medicine professor leading clinical rounds.",
    generated_by: "manual",
    metadata: {
      isCustomPersona: true,
      personaClass: "professor",
      sex: "female",
      voiceId: "charlotte",
    },
  },
];

function SelectorHarness({
  initialReadOnly = false,
  onRequestEdit,
  onStateChange,
}: {
  initialReadOnly?: boolean;
  onRequestEdit?: () => void;
  onStateChange?: (additional: CustomCasePersonaConfig[]) => void;
}) {
  const [readOnly, setReadOnly] = useState(initialReadOnly);
  const [selectedRoles, setSelectedRoles] = useState<SelectableCasePersonaRole[]>([
    "owner",
    "veterinary-nurse",
  ]);
  const [additionalPersonas, setAdditionalPersonas] = useState<CustomCasePersonaConfig[]>([]);
  const [ownerConfig, setOwnerConfig] = useState<PersonaConfig>({
    displayName: "Mary Brown",
    sex: "female",
    voiceId: "alice",
    imageUrl: "",
  });
  const [nurseConfig, setNurseConfig] = useState<PersonaConfig>({
    displayName: "Sarah Mitchell",
    sex: "female",
    voiceId: "nova",
    imageUrl: "",
  });
  const [vetConfig, setVetConfig] = useState<CustomCasePersonaConfig>({
    roleKey: "veterinarian",
    personaClass: "veterinarian",
    displayName: "Dr. Aaron Smith",
    sex: "male",
    voiceId: "george",
    imageUrl: "",
    behaviorPrompt: "",
  });
  const [techConfig, setTechConfig] = useState<CustomCasePersonaConfig>({
    roleKey: "lab-technician",
    personaClass: "lab-technician",
    displayName: "Alex Taylor",
    sex: "neutral",
    voiceId: "alloy",
    imageUrl: "",
    behaviorPrompt: "",
  });

  const handleAdditionalChange = (next: CustomCasePersonaConfig[]) => {
    setAdditionalPersonas(next);
    onStateChange?.(next);
  };

  return (
    <CasePersonaSelector
      caseId="case-strangles"
      species="Equine"
      selectedRoles={selectedRoles}
      onToggleRole={(role) =>
        setSelectedRoles((prev) =>
          prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
        )
      }
      ownerConfig={ownerConfig}
      onOwnerChange={setOwnerConfig}
      nurseConfig={nurseConfig}
      onNurseChange={setNurseConfig}
      nurseSpecialization={{ speciesKey: "equine", displayName: "Sarah Mitchell" }}
      vetConfig={vetConfig}
      onVetChange={setVetConfig}
      techConfig={techConfig}
      onTechChange={setTechConfig}
      additionalPersonas={additionalPersonas}
      onAdditionalPersonasChange={handleAdditionalChange}
      onRequestEdit={() => {
        setReadOnly(false);
        onRequestEdit?.();
      }}
      readOnly={readOnly}
    />
  );
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe("CasePersonaSelector unlimited additional personas (two-step Persona Type -> Individual Persona)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    fetchSpy = vi.spyOn(globalThis, "fetch" as any).mockImplementation(async (input: any) => {
      const url = String(input ?? "");
      if (url.includes("/api/global-personas")) {
        return {
          ok: true,
          json: async () => ({ personas: MOCK_GLOBAL_PERSONAS }),
        } as Response;
      }
      if (url.includes("/api/admin/nurse-specializations")) {
        return {
          ok: true,
          json: async () => ({
            specializations: [
              {
                id: "spec-equine-1",
                species_key: "equine",
                display_name: "Sarah Mitchell",
                sex: "female",
                voice_id: "nova",
                behavior_prompt: "Equine nurse.",
              },
            ],
          }),
        } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    });
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    fetchSpy.mockRestore();
  });

  it("supports clicking + Add a Persona, selecting Persona Type -> Individual Persona, avoiding voice collisions, adding multiple personas, and removing one", async () => {
    let latestAdditional: CustomCasePersonaConfig[] = [];
    const onRequestEdit = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <SelectorHarness
          initialReadOnly={true}
          onRequestEdit={onRequestEdit}
          onStateChange={(next) => {
            latestAdditional = next;
          }}
        />,
      );
      await flushMicrotasks();
    });

    const addBtn = container.querySelector('[data-testid="add-case-persona-btn"]') as HTMLButtonElement | null;
    expect(addBtn).not.toBeNull();
    expect(addBtn?.textContent).toContain("Add a Persona");

    // Clicking "+ Add a Persona" in read-only mode unlocks editing AND adds the first card immediately
    await act(async () => {
      addBtn?.click();
      await flushMicrotasks();
    });
    expect(onRequestEdit).toHaveBeenCalledTimes(1);
    expect(latestAdditional).toHaveLength(1);

    // Step 1 (Persona Type) starts blank and lists all 7 PERSONA_CLASSES; Step 2 is disabled until Step 1 is chosen
    const typeSelect = container.querySelector("#additional-persona-type-0") as HTMLSelectElement | null;
    const individualSelect = container.querySelector("#additional-persona-individual-0") as HTMLSelectElement | null;
    expect(typeSelect).not.toBeNull();
    expect(individualSelect).not.toBeNull();
    expect(typeSelect?.value).toBe("");
    expect(individualSelect?.disabled).toBe(true);
    const typeValues = Array.from(typeSelect!.options).map((o) => o.value).filter(Boolean);
    expect(typeValues).toEqual(PERSONA_CLASSES.map((c) => c.id));

    // Step 1: Select "producer" (Agricultural Producer / Yard Manager)
    await act(async () => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        "value",
      )?.set;
      nativeValueSetter?.call(typeSelect, "producer");
      typeSelect?.dispatchEvent(new Event("change", { bubbles: true }));
      await flushMicrotasks();
    });

    // Step 2 is now enabled and strictly filters library individuals to "producer" personas
    const individualSelectAfter = container.querySelector("#additional-persona-individual-0") as HTMLSelectElement;
    expect(individualSelectAfter.disabled).toBe(false);
    const indOptionValues = Array.from(individualSelectAfter.options).map((o) => o.value);
    expect(indOptionValues).toContain("__custom__");
    expect(indOptionValues).toContain("gp-yard-sarah");
    expect(indOptionValues).toContain("gp-yard-tom");
    expect(indOptionValues).not.toContain("gp-prof-evans");

    // Step 2: Select saved individual "Sarah Jenkins" (whose saved voice "alice" collides with Owner's voice "alice")
    await act(async () => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        "value",
      )?.set;
      nativeValueSetter?.call(individualSelectAfter, "gp-yard-sarah");
      individualSelectAfter.dispatchEvent(new Event("change", { bubbles: true }));
      await flushMicrotasks();
    });

    expect(latestAdditional[0].displayName).toBe("Sarah Jenkins");
    expect(latestAdditional[0].personaClass).toBe("producer");
    expect(latestAdditional[0].roleKey).toBe("producer-sarah-jenkins");
    expect(latestAdditional[0].sourcePersonaId).toBe("global:gp-yard-sarah");
    const yardCard = container.querySelector('[data-testid="additional-persona-card-0"]')!;
    expect(yardCard.textContent).toContain("Change picture");
    expect(yardCard.querySelector("img")?.src).toBe(MOCK_GLOBAL_PERSONAS[0].image_url);
    expect(latestAdditional[0].behaviorPrompt).toContain("Willow Brook Stables");
    // Auto-reassigned away from Owner's taken voice "alice"
    expect(latestAdditional[0].voiceId).not.toBe("alice");

    // Add a 2nd and 3rd additional persona ("Add another persona") to prove indefinite count
    const addAnotherBtn = container.querySelector('[data-testid="add-another-persona-btn"]') as HTMLButtonElement | null;
    expect(addAnotherBtn).not.toBeNull();
    await act(async () => {
      addAnotherBtn?.click();
      await flushMicrotasks();
    });
    await act(async () => {
      (container.querySelector('[data-testid="add-another-persona-btn"]') as HTMLButtonElement)?.click();
      await flushMicrotasks();
    });
    expect(latestAdditional).toHaveLength(3);
    expect(new Set(latestAdditional.map((p) => p.roleKey)).size).toBe(3);

    // Remove the 2nd additional persona
    const removeButtons = container.querySelectorAll('button[aria-label^="Remove persona"]');
    expect(removeButtons.length).toBe(3);
    await act(async () => {
      (removeButtons[1] as HTMLButtonElement).click();
      await flushMicrotasks();
    });
    expect(latestAdditional).toHaveLength(2);
    expect(latestAdditional[0].roleKey).toBe("producer-sarah-jenkins");

    // Selecting an individual with no portrait must not carry over the previous person's face.
    act(() => {
      individualSelectAfter.value = "gp-yard-tom";
      individualSelectAfter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(latestAdditional[0].imageUrl).toBe("");
    expect(yardCard.querySelector("img")).toBeNull();
    expect(yardCard.textContent).toContain("Add picture");
  });

  it("generates collision-free additional role keys when duplicate names are added", () => {
    const first = buildAdditionalPersonaRoleKey("producer", "Sarah Jenkins", []);
    const second = buildAdditionalPersonaRoleKey("producer", "Sarah Jenkins", [first]);
    const third = buildAdditionalPersonaRoleKey("producer", "Sarah Jenkins", [first, second]);
    expect(first).toBe("producer-sarah-jenkins");
    expect(second).toBe("producer-sarah-jenkins-2");
    expect(third).toBe("producer-sarah-jenkins-3");
  });
});

describe("Live directory, role resolution, UI controls, and prompt isolation for additional personas", () => {
  it("indexes producer, professor, and assistant personas separately without overwriting or fabricating owner", () => {
    const dir = buildPersonaDirectoryMap([
      {
        role_key: "veterinarian",
        display_name: "Dr. Aaron Smith",
        sex: "male",
        metadata: { personaClass: "veterinarian", voiceId: "george" },
      },
      {
        role_key: "veterinary-nurse",
        display_name: "Sarah Mitchell",
        sex: "female",
        metadata: { personaClass: "veterinary-nurse", voiceId: "nova" },
      },
      {
        role_key: "producer-sarah-jenkins",
        display_name: "Sarah Jenkins",
        sex: "female",
        image_url: MOCK_GLOBAL_PERSONAS[0].image_url,
        behavior_prompt: "Yard manager at Willow Brook Stables.",
        metadata: { personaClass: "producer", voiceId: "charlotte" },
      },
      {
        role_key: "professor-dr-evans",
        display_name: "Prof. Claire Evans",
        sex: "female",
        metadata: { personaClass: "professor", voiceId: "lily" },
      },
    ]);

    expect(dir["owner"]).toBeUndefined();
    expect(dir["producer-sarah-jenkins"]?.displayName).toBe("Sarah Jenkins");
    expect(dir["producer-sarah-jenkins"]?.portraitUrl).toBe(MOCK_GLOBAL_PERSONAS[0].image_url);
    expect(dir["professor-dr-evans"]?.displayName).toBe("Prof. Claire Evans");
    expect(dir["veterinarian"]?.displayName).toBe("Dr. Aaron Smith");
    expect(dir["veterinary-nurse"]?.displayName).toBe("Sarah Mitchell");
  });

  it("preserves all standard and additional personas in Live visibility and explicit stage routing", () => {
    const selected = [
      "veterinarian",
      "veterinary-nurse",
      "producer-sarah-jenkins",
      "professor-dr-evans",
    ];
    const visible = resolveVisibleLivePersonaRoles({
      selectedPersonaRoles: selected,
      stageRoles: new Set(["veterinarian", "producer-sarah-jenkins"]),
      personaDirectoryKeys: selected,
      activePersonaKey: "veterinarian",
      hasLabStage: false,
    });
    expect(visible).toEqual([
      "veterinarian",
      "veterinary-nurse",
      "producer-sarah-jenkins",
      "professor-dr-evans",
    ]);

    const yardStage: Stage = {
      id: "stage-yard",
      title: "Yard Biosecurity & History",
      description: "Discuss isolation and horse movements with the yard manager.",
      role: "Sarah Jenkins",
      personaRoleKey: "producer-sarah-jenkins",
      completed: false,
      settings: { stage_type: "history" },
    };
    expect(resolveLivePersonaRoleKey(yardStage)).toBe("producer-sarah-jenkins");
    expect(
      resolveEffectiveStagePersonaRole("producer-sarah-jenkins", selected, { isFirstStage: true }),
    ).toBe("producer-sarah-jenkins");

    const uiMeta = getLivePersonaUiMeta("producer-sarah-jenkins", {
      displayName: "Sarah Jenkins",
      metadata: { personaClass: "producer" },
    });
    expect(uiMeta.avatarLabel).toBe("Sarah (Yard Manager)");
    expect(uiMeta.tabLabel).toBe("SARAH · YARD MGR");
    expect(uiMeta.fallbackText).toBe("SJ");
  });

  it("renders 3 and 5+ personas (including Yard Manager) cleanly in LiveControls and PersonaHeader", () => {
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
          { roleKey: "owner", label: "OWNER", fallbackText: "OWN", isActive: true },
          { roleKey: "veterinarian", label: "VET", fallbackText: "VET", isActive: false },
          { roleKey: "veterinary-nurse", label: "NURSE", fallbackText: "NUR", isActive: false },
          {
            roleKey: "producer-sarah-jenkins",
            label: "Sarah (Yard Manager)",
            fallbackText: "SJ",
            isActive: false,
          },
          {
            roleKey: "professor-dr-evans",
            label: "Prof. Evans (Tutor)",
            fallbackText: "CE",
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

    expect(html).toContain('data-persona="producer-sarah-jenkins"');
    expect(html).toContain('data-testid="switch-callout-producer-sarah-jenkins"');
    expect(html).toContain("Click to talk to Sarah (Yard Manager)");
    expect(html).toContain('data-persona="professor-dr-evans"');

    const headerHtml = renderToStaticMarkup(
      <PersonaHeader
        persona={{
          roleKey: "producer-sarah-jenkins",
          displayName: "Sarah Jenkins",
          systemInstruction: "Yard manager",
        }}
        stageTitle="Yard Biosecurity"
        isSpeaking={false}
      />,
    );
    expect(headerHtml).toContain("Sarah Jenkins");
    expect(headerHtml).toContain("Yard Manager / Producer");
  });

  it("builds Yard Manager prompt with Producer rules + author precedence + DISCLAIMER_SUPPRESSION, without Nurse tool or Tutor knowledge base", () => {
    const caseItem: Case = {
      id: "case-strangles",
      title: "Catalina - Strangles Outbreak",
      description: "3yo cob mare with dull demeanour on a livery yard.",
      species: "Equine",
      category: "Equine Medicine",
      difficulty: "Medium",
      estimatedTime: 25,
      imageUrl: "",
      patientName: "Catalina",
      condition: "Poor appetite and nasal discharge",
      details: "Secret clinical note with lab values.",
      physicalExamFindings: "Rectal temperature: 39.4 C",
      diagnosticFindings: "Streptococcus equi PCR: Positive",
      knowledgeBase: "INTERNAL TUTOR RUBRIC: Grade isolation plan against BHS Strangles guidelines.",
      selectedPersonaRoles: ["owner", "veterinary-nurse", "veterinarian", "producer-sarah-jenkins"],
      structuredFindings: [
        {
          id: "strangles-pcr",
          title: "Strangles PCR",
          content: "Positive for Streptococcus equi subsp. equi",
        },
      ],
    };
    const stage: Stage = {
      id: "s1",
      title: "Biosecurity Discussion",
      description: "Plan isolation with yard management.",
      role: "Yard Manager",
      personaRoleKey: "producer-sarah-jenkins",
      completed: false,
      settings: { stage_type: "custom", allow_physical: true, allow_diagnostics: true },
    };

    const result = buildPersonaSystemInstruction({
      caseItem,
      stage,
      stages: [stage],
      currentStageIndex: 0,
      personaRoleKey: "producer-sarah-jenkins",
      hasClinicalDataTeam: true,
      persona: {
        displayName: "Sarah Jenkins",
        personaClass: "producer",
        behaviorPrompt: "You manage 24 horses at Willow Brook Stables. Two isolation boxes are free at the far end of the barn.",
      },
    });

    expect(result.tools).toBeUndefined();
    expect(result.systemInstruction).toContain("YARD MANAGER / AGRICULTURAL PRODUCER PERSONA RULES:");
    expect(result.systemInstruction).toContain("Willow Brook Stables");
    expect(result.systemInstruction).toContain("AUTHOR OVERRIDE");
    expect(result.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(result.systemInstruction).not.toContain("CASE KNOWLEDGE BASE");
    expect(result.systemInstruction).not.toContain("Streptococcus equi PCR: Positive");
    expect(result.systemInstruction).not.toContain("release_findings");
  });

  it("persists multiple additional personas (including Yard Manager and custom species nurse) via ensureCasePersonas", async () => {
    const upsertedCustom: Record<string, unknown>[] = [];
    const mockSupabase = {
      from: (table: string) => {
        if (table === "case_personas") {
          return {
            select: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
            insert: async () => ({ error: null }),
            upsert: async (rows: Record<string, unknown>[]) => {
              upsertedCustom.push(...rows);
              return { error: null };
            },
            delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          };
        }
        if (table === "nurse_specializations") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "spec-equine-1",
                    species_key: "equine",
                    display_name: "Sarah Mitchell",
                    image_url: "https://example.com/nurse.png",
                    sex: "female",
                    voice_id: "nova",
                    skills: [],
                    lab_reference_ranges: { WBC: "5.0-11.0" },
                    vital_reference_ranges: { HR: "28-44 bpm" },
                    common_pathologies: [],
                    metadata: {},
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    await ensureCasePersonas(
      mockSupabase,
      "case-strangles",
      { id: "case-strangles", species: "Equine", title: "Strangles" },
      {
        selectedRoles: ["producer-sarah-jenkins", "veterinary-nurse-equine-2"],
        customPersonas: [
          {
            roleKey: "producer-sarah-jenkins",
            personaClass: "producer",
            displayName: "Sarah Jenkins",
            sex: "female",
            voiceId: "charlotte",
            behaviorPrompt: "Yard manager of Willow Brook Stables.",
            sourcePersonaId: "global:gp-yard-sarah",
            imageUrl: "https://example.com/case-only.png",
          },
          {
            roleKey: "veterinary-nurse-equine-2",
            personaClass: "veterinary-nurse",
            displayName: "Sarah Mitchell (equine Nurse)",
            sex: "female",
            voiceId: "lily",
            behaviorPrompt: "Second equine nurse.",
            sourcePersonaId: "nurse-spec:spec-equine-1",
          },
        ],
      },
    );

    expect(upsertedCustom).toHaveLength(2);
    expect(upsertedCustom[0].role_key).toBe("producer-sarah-jenkins");
    expect(upsertedCustom[0]).toMatchObject({ image_url: "https://example.com/case-only.png", status: "ready" });
    expect((upsertedCustom[0].metadata as any).personaClass).toBe("producer");
    expect(upsertedCustom[1].role_key).toBe("veterinary-nurse-equine-2");
    expect((upsertedCustom[1].metadata as any).nurseSpecialization?.speciesKey).toBe("equine");
  });
});
