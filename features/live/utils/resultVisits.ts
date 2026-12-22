import { isRecheckTransitionStage, type Stage } from "@/features/stages/types";
import type { StructuredFindingBlock } from "@/features/cases/models/structuredFindings";
import type { RevealedFinding } from "../components/test-results-panel";
import { extractRepeatQualifier } from "./resultPanelGrouping";

export type ResultVisit = { start: number; label: string };

export const INITIAL_VISIT: ResultVisit = { start: 0, label: "Initial consultation" };

function visitLabel(stage: Stage | undefined, fallback: string): string {
  const label = stage?.settings?.result_visit_label;
  return typeof label === "string" && label.trim() ? label.trim() : fallback;
}

// A written transition starts a new visit only when the learner continues past it.
export function reachedResultVisits(stages: readonly Stage[], currentStageIndex: number): ResultVisit[] {
  const visits = [{ start: 0, label: visitLabel(stages[0], INITIAL_VISIT.label) }];
  for (let i = 0; i < currentStageIndex && i < stages.length; i++) {
    const stage = stages[i];
    if (stage.isActive === false || !isRecheckTransitionStage(stage)) continue;
    visits.push({ start: i + 1, label: visitLabel(stage, `Recheck #${visits.length}`) });
  }
  return visits;
}

function visitStart(visits: readonly ResultVisit[], stageIndex = 0): number {
  for (let i = visits.length - 1; i > 0; i--) {
    if (visits[i].start <= stageIndex) return visits[i].start;
  }
  return 0;
}

export function resultsForVisit(
  findings: RevealedFinding[], visits: readonly ResultVisit[], start: number,
): RevealedFinding[] {
  if (visits.length <= 1) return findings;
  return findings.filter(f => (f.visitStart ?? visitStart(visits, f.stageIndex)) === start);
}

// Scope the local deduplication key before polling, tool and handover paths compare it.
// Keep the original key for the server's workup checks and the release index for feedback.
export function scopeVisitResults(
  items: RevealedFinding[], visits: readonly ResultVisit[], stageIndex: number,
  cards: readonly StructuredFindingBlock[] = [],
): RevealedFinding[] {
  if (visits.length <= 1) return items;
  return items.map(item => {
    if (!item?.key) return item;
    // A dated specimen reviewed later still belongs to its authored visit.
    const card = item.source === "diagnostic" && item.category && extractRepeatQualifier(item.category)
      ? cards.find(c => c.title === item.category && c.availableFromStage !== undefined)
      : undefined;
    const start = visitStart(visits, card?.availableFromStage ?? stageIndex);
    if (!start) return { ...item, visitStart: 0 };
    return { ...item, visitStart: start, sourceKey: item.key, key: `${item.key}::visit-${start}` };
  });
}
