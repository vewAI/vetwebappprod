"use client";

import { useMemo } from "react";
import type { Case } from "@/features/case-selection/models/case";
import { isRecheckTransitionStage, type Stage } from "@/features/stages/types";
import type { PersonaEntry } from "@/features/chat/hooks/usePersonaDirectory";
import { GEMINI_VOICE_MAP, type PersonaInstruction } from "../types";
import { buildPersonaSystemInstruction } from "../services/systemInstructionBuilder";
import { resolveLivePersonaRoleKey } from "../utils/resolveLivePersonaRoleKey";
import {
  hasNurseOrLabPartnerForTutor,
  isClinicalDataStaffRole,
  resolveEffectiveStagePersonaRole,
} from "../utils/resolveLivePersonas";
import { formatSpeciesKnowledgePrompt, extractSpecializationFromMetadata } from "@/features/personas/services/speciesKnowledgeFormatter";
import { extractPersonaClass } from "@/features/personas/models/personaClass";
import { extractOwnerBehaviorProfile } from "@/features/personas/utils/ownerBehaviorProfile";

/**
 * Build the active PersonaInstruction for the live session.
 *
 * @param overrideRoleKey When set (user clicked a persona avatar), that role
 *   is used instead of the stage-derived one, enabling free switching across
 *   all standard and additional case personas mid-stage. Pass null to follow
 *   the stage persona.
 */
export function usePersonaSwitcher(
  caseItem: Case | null,
  stages: Stage[],
  currentStageIndex: number,
  personaDirectory: Record<string, PersonaEntry>,
  overrideRoleKey: string | null = null
): PersonaInstruction | null {
  return useMemo(() => {
    if (!caseItem || stages.length === 0) return null;

    const stage = stages[currentStageIndex];
    if (!stage) return null;
    if (isRecheckTransitionStage(stage)) return null;

    // Follow the stage by default (respecting the case's selected personas),
    // unless the user manually selects a persona tab/icon.
    const stageRoleKey = resolveLivePersonaRoleKey(stage);
    const personaRoleKey =
      overrideRoleKey ??
      resolveEffectiveStagePersonaRole(stageRoleKey, caseItem.selectedPersonaRoles, {
        isFirstStage: currentStageIndex === 0,
        personaDirectoryKeys: Object.keys(personaDirectory),
      });

    // Get persona data from directory (fall back to base "veterinarian" key if stage uses a custom vet slug)
    const personaEntry =
      personaDirectory[personaRoleKey] ??
      (personaRoleKey.startsWith("veterinarian-") ? personaDirectory["veterinarian"] : undefined);

    const personaClass = extractPersonaClass(personaRoleKey, personaEntry?.metadata ?? null);

    // Inject owner_background strictly for the primary owner persona only
    const ownerBackground = personaRoleKey === "owner" ? caseItem.ownerBackground : undefined;

    // Inject case-specific persona instructions strictly for the matching role only
    const personaCaseInstructions =
      personaRoleKey === "veterinarian" || personaRoleKey.startsWith("veterinarian-")
        ? caseItem.personaInstructions?.veterinarian
        : personaRoleKey === "veterinary-nurse"
          ? caseItem.personaInstructions?.["veterinary-nurse"]
          : personaRoleKey === "lab-technician"
            ? caseItem.personaInstructions?.["lab-technician"]
            : undefined;

    // Detect whether a Nurse or Lab Tech is available in a separate tab alongside the Tutor
    const hasClinicalDataTeam = hasNurseOrLabPartnerForTutor({
      selectedPersonaRoles: caseItem.selectedPersonaRoles,
      personaDirectoryKeys: Object.keys(personaDirectory),
    });

    // Extract and format species-specific knowledge for nurse/lab personas (standard or additional)
    let speciesKnowledge: string | undefined;
    if (isClinicalDataStaffRole(personaRoleKey) && personaEntry?.metadata) {
      const spec = extractSpecializationFromMetadata(personaEntry.metadata);
      if (spec) {
        speciesKnowledge = formatSpeciesKnowledgePrompt(spec);
      }
    }

    return buildPersonaSystemInstruction({
      caseItem,
      stage,
      stages,
      currentStageIndex,
      personaRoleKey,
      ownerBackground,
      personaCaseInstructions,
      hasClinicalDataTeam,
      hasYardManager: (caseItem.selectedPersonaRoles?.length
        ? caseItem.selectedPersonaRoles
        : stages.map(stage => resolveLivePersonaRoleKey(stage))
      ).some(role => extractPersonaClass(role, personaDirectory[role]?.metadata ?? null) === "producer"),
      persona: personaEntry
        ? {
            displayName: personaEntry.displayName,
            portraitUrl: personaEntry.portraitUrl,
            sex: personaEntry.sex,
            behaviorPrompt: personaEntry.behaviorPrompt,
            ownerBehaviorProfile: extractOwnerBehaviorProfile(personaEntry.metadata),
            personaClass,
            speciesKnowledge,
            voiceName: personaEntry.sex ? GEMINI_VOICE_MAP[personaEntry.sex] ?? "Aoede" : "Aoede",
          }
        : undefined,
    });
  }, [caseItem, stages, currentStageIndex, personaDirectory, overrideRoleKey]);
}
