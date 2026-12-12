import { describe, expect, it } from "vitest";
import {
  buildFindingsQueryFromToolArgs,
  buildNurseFindingsToolDeclarations,
  PHYSICAL_PARAMETER_IDS,
  PHYSICAL_PARAMETER_LABELS,
  parseReleaseFindingsToolArgs,
  RELEASE_FINDINGS_TOOL_NAME,
} from "@/features/live/services/liveFindingsTool";
import { wasTurnHandledByFindingsTool } from "@/features/live/utils/findingsLookupState";

function declarationFor(params: { allowPhysical: boolean; allowDiagnostics?: boolean }) {
  const bundle = buildNurseFindingsToolDeclarations({
    personaRoleKey: "veterinary-nurse",
    stagePermissions: {
      allowPhysical: params.allowPhysical,
      allowDiagnostics: params.allowDiagnostics ?? true,
    },
  });
  expect(bundle).toBeTruthy();
  const declaration = bundle![0].functionDeclarations[0];
  expect(declaration.name).toBe(RELEASE_FINDINGS_TOOL_NAME);
  return declaration;
}

describe("Stage 1: canonical physical IDs in release_findings", () => {
  it("offers a closed enum of physical parameter IDs instead of free text", () => {
    const declaration = declarationFor({ allowPhysical: true });
    const physical = declaration.parameters.properties?.physical_parameters;
    expect(physical?.type).toBe("ARRAY");
    const enumIds = physical?.items?.enum ?? [];
    expect(enumIds.length).toBe(PHYSICAL_PARAMETER_IDS.length);
    expect(enumIds).toContain("temperature");
    expect(enumIds).toContain("rectal_palpation");
    expect(enumIds).toContain("tracheal_auscultation");
    expect(enumIds).not.toContain("tracheal_wash");
  });

  it("gives every enum ID a readable label", () => {
    for (const id of PHYSICAL_PARAMETER_IDS) {
      expect(PHYSICAL_PARAMETER_LABELS[id], `missing label for ${id}`).toBeTruthy();
    }
  });

  it("keeps the enum out of diagnostic-only stages", () => {
    const declaration = declarationFor({ allowPhysical: false });
    expect(declaration.parameters.properties?.physical_parameters).toBeUndefined();
  });

  it("asks one clarifying question for ambiguous anatomy", () => {
    const declaration = declarationFor({ allowPhysical: true });
    expect(declaration.description).toMatch(/ambiguous/i);
    expect(declaration.description).toMatch(/rectal/i);
  });

  it("normalizes enum IDs and human labels to the canonical ID", () => {
    expect(parseReleaseFindingsToolArgs({ physical_parameters: ["Rectal Temperature"] }).physicalParameters).toEqual([
      "temperature",
    ]);
    expect(parseReleaseFindingsToolArgs({ physical_parameters: ["digital pulses"] }).physicalParameters).toEqual([
      "digital_pulse",
    ]);
    expect(
      parseReleaseFindingsToolArgs({ physical_parameters: ["rectal_palpation"] }).physicalParameters,
    ).toEqual(["rectal_palpation"]);
  });

  it("builds a readable lookup query from the enum ID", () => {
    const parsed = parseReleaseFindingsToolArgs({
      physical_parameters: ["temperature", "heart_rate"],
    });
    const query = buildFindingsQueryFromToolArgs(parsed);
    expect(query.userText).toBe("rectal temperature, heart rate");
    expect(query.hasAnyRequest).toBe(true);
  });
});

describe("Stage 1: transcript matcher stays idle when the tool released the turn", () => {
  it("skips the same message the tool already handled", () => {
    expect(
      wasTurnHandledByFindingsTool({
        lastClinicalMsgId: "m-7",
        toolHandledMsgId: "m-7",
      }),
    ).toBe(true);
  });

  it("runs for a different message or an explicit retry", () => {
    expect(
      wasTurnHandledByFindingsTool({ lastClinicalMsgId: "m-8", toolHandledMsgId: "m-7" }),
    ).toBe(false);
    expect(wasTurnHandledByFindingsTool({ lastClinicalMsgId: "m-7", toolHandledMsgId: "" })).toBe(false);
    expect(
      wasTurnHandledByFindingsTool({
        lastClinicalMsgId: "m-7",
        toolHandledMsgId: "m-7",
        isRetryOrPanelFollowUp: true,
      }),
    ).toBe(false);
  });
});
