// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Stage } from "@/features/stages/types";
import { TestResultsPanel, type RevealedFinding } from "../components/test-results-panel";
import { reachedResultVisits, scopeVisitResults, resultsForVisit } from "../utils/resultVisits";

function stage(id: string, type = "physical", label = ""): Stage {
  return { id, title: id, completed: false, description: "", role: "nurse",
    settings: { stage_type: type, result_visit_label: label } };
}

const stages = [
  stage("arrival"), stage("tests", "laboratory"),
  stage("notice", "recheck_transition"), stage("exam"), stage("repeat tests", "laboratory"),
  stage("notice2", "recheck_transition"), stage("exam2"),
];
const visits = (index: number) => reachedResultVisits(stages, index);
const pulse = (stageIndex: number, value: string): RevealedFinding => ({
  key: "phys:pulse", label: "Heart rate", source: "physical", value, stageIndex, revealedAt: stageIndex,
});

describe("Result Panel visits", () => {
  it("counts active recheck transitions only after Continue and accepts author labels", () => {
    expect(visits(2).map(v => v.label)).toEqual(["Initial consultation"]);
    expect(visits(5).map(v => v.label)).toEqual(["Initial consultation", "Recheck #1"]);
    expect(visits(6).at(-1)?.label).toBe("Recheck #2");
    const edited = [
      stage("admission", "history", " Admission "), { ...stages[2], isActive: false },
      stage("another", "recheck_transition", "Four hours later"), stage("exam"),
    ];
    expect(reachedResultVisits(edited, 3).map(v => v.label)).toEqual(["Admission", "Four hours later"]);
  });

  it("deduplicates within a visit but separates repeat measurements and preserves the server key", () => {
    const results = [0, 1, 3, 4, 6].map(i => scopeVisitResults([pulse(i, String(i))], visits(i), i)[0]);
    expect(new Set(results.map(f => f.key)).size).toBe(3);
    expect(results[0].key).toBe("phys:pulse");
    expect(results[2].sourceKey).toBe("phys:pulse");
    expect(resultsForVisit(results, visits(6), 3)).toEqual(results.slice(2, 4));
  });

  it("keeps a previous sample with its visit when explicitly retrieved at recheck", () => {
    const cards = [1, 4].map((availableFromStage, i) => ({
      id: String(i), title: `Biochemistry (Day ${i + 1})`, content: "", availableFromStage,
    }));
    const reports = cards.map(card => ({
      ...pulse(4, "value"), source: "diagnostic" as const, category: card.title, key: "diag:ck", label: "CK",
    }));
    const result = scopeVisitResults(reports, visits(4), 4, cards);
    expect(resultsForVisit(result, visits(4), 0).map(f => f.category)).toEqual([cards[0].title]);
    expect(resultsForVisit(result, visits(4), 3).map(f => f.category)).toEqual([cards[1].title]);
    // A general availability threshold is not a specimen date.
    const generic = scopeVisitResults([{ ...reports[0], category: "Biochemistry" }], visits(4), 4,
      [{ ...cards[0], title: "Biochemistry" }]);
    expect(generic[0].visitStart).toBe(3);
  });

  it("hides future visits, isolates notices and results, and switches visits by keyboard", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (index: number, findings: RevealedFinding[], notices: string[] = []) =>
      act(() => root.render(<TestResultsPanel findings={findings} visits={visits(index)}
        notRecorded={notices} defaultOpen />));
    const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Clinical visits"] [role="tab"]')];
    const first = pulse(0, "81 bpm");
    const repeat = pulse(3, "65 bpm");
    try {
      render(0, [first]);
      expect(tabs()).toHaveLength(0);
      expect(container.textContent).toContain("81 bpm");
      render(3, [first]);
      expect(tabs().map(t => t.textContent)).toEqual(["Initial consultation", "Recheck #1"]);
      expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
      expect(container.textContent).not.toContain("81 bpm");
      expect(container.textContent).toContain("Request a test");
      render(3, [first, repeat], ["Missing parameter"]);
      expect(container.textContent).toContain("65 bpm");
      act(() => tabs()[0].click());
      expect(container.textContent).toContain("81 bpm");
      expect(container.textContent).not.toContain("65 bpm");
      expect(container.textContent).not.toContain("Missing parameter");
      act(() => { tabs()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
      expect(document.activeElement).toBe(tabs()[1]);
      expect(container.textContent).toContain("65 bpm");
      expect(container.textContent).toContain("Missing parameter");
      render(6, [first, repeat, pulse(6, "52 bpm")]);
      expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
      expect(container.textContent).toContain("52 bpm");
      expect(container.textContent).not.toContain("65 bpm");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
