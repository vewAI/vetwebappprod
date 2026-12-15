// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
import {
  reconcileFluidDifferentialPercentagesTo100,
  resolveUnrecordedWithNormalSimulation,
  simulateSpecialisedNormalFinding,
} from "@/features/live/services/normalRangeSimulator";
import {
  classifyFindingPanel,
  groupFindingsIntoPanels,
  stripInitialQualifierForStudent,
} from "@/features/live/utils/resultPanelGrouping";
import {
  isStructuredBlockAvailableAtStage,
  normalizeStructuredFindings,
  withStructuredFindings,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";
import { buildFindingsQueryFromToolArgs, buildNurseFindingsToolDeclarations } from "@/features/live/services/liveFindingsTool";
import type { FindingItem } from "@/app/api/live/findings/route";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import { StructuredFindingsEditor } from "@/features/cases/components/structured-findings-editor";
import { CaseKnowledgeBaseEditor } from "@/features/cases/components/case-knowledge-base-editor";
import {
  createEmptyCaseKnowledgeBase,
  formatCaseKnowledgeBaseForPrompt,
  readCaseKnowledgeBase,
  withCaseKnowledgeBase,
} from "@/features/cases/models/caseKnowledgeBase";
import { mapDbCaseToCase } from "@/features/case-selection/services/caseService";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();
const mockAuthorizeAttemptAccess = vi.fn();
const mockGenerateGeminiText = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

vi.mock("@/app/api/_lib/authorization", () => ({
  authorizeAttemptAccess: (...args: unknown[]) => mockAuthorizeAttemptAccess(...args),
}));

vi.mock("@/app/api/_lib/gemini", () => ({
  generateGeminiText: (...args: unknown[]) => mockGenerateGeminiText(...args),
}));

vi.mock("@/features/live/services/liveFindingsMatcher", () => ({
  matchFindingsSemantically: vi.fn(async () => ({ items: [], notRecorded: [], usedLlm: false })),
}));

vi.mock("@/features/live/services/transcriptCleanupService", () => ({
  cleanupLiveTranscriptForFeedback: vi.fn(async ({ entries }: { entries: unknown[] }) => ({
    entries,
    repairs: [],
  })),
  formatResultPanelAuditTrail: vi.fn(() => ""),
}));

function makeMockDb(caseRow: Record<string, unknown>) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === "case_stages") {
                return {
                  data: { settings: { allow_physical: true, allow_diagnostics: true }, stage_prompt: "" },
                  error: null,
                };
              }
              return { data: null, error: null };
            },
          }),
          maybeSingle: async () => {
            if (table === "cases") return { data: caseRow, error: null };
            return { data: null, error: null };
          },
          order: () => ({ limit: async () => ({ data: [], error: null }) }),
        }),
      }),
    }),
  };
}

describe("Specialised test normal defaults, 100%-summed cytology, Initial label hiding, stage locking & Case Knowledge Base", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
    mockAuthorizeAttemptAccess.mockResolvedValue({
      allowed: true,
      notFound: false,
      error: null,
      attempt: { id: "att-1", case_id: "case-kb-1" },
    });
    mockGenerateGeminiText.mockResolvedValue("## Feedback\nGood diagnostic reasoning.");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function lookup(
    blocks: StructuredFindingBlock[], tests: string[], reportIds: string[] = [],
    physical = "", physicalParameters: string[] = [],
    options: { media?: unknown[]; stageIndex?: number; workup?: boolean; revealedFindings?: FindingItem[]; studentRequest?: string } = {},
  ): Promise<{ items: FindingItem[]; blockedByStage: string[]; heldForWorkup: unknown[] }> {
    const db = makeMockDb({
      id: "case-kb-1", species: "equine", difficulty: options.workup ? "Easy" : "Hard", media: options.media,
      physical_exam_findings: physical, settings: withStructuredFindings({}, blocks),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
    const { POST } = await import("@/app/api/live/findings/route");
    const query = buildFindingsQueryFromToolArgs({ reportIds, diagnosticTests: tests, physicalParameters }, blocks);
    const res = await POST(new Request("http://localhost/api/live/findings", {
      method: "POST",
      body: JSON.stringify({
        caseId: "case-kb-1", stageId: "s", stageIndex: options.stageIndex ?? 1, isToolCall: true,
        enforceWorkupOrder: options.workup, revealedFindings: options.revealedFindings, studentRequest: options.studentRequest,
        stageType: physical ? "physical" : "laboratory", personaRoleKey: "veterinary-nurse", ...query,
      }),
    }));
    expect(res.status).toBe(200);
    return res.json();
  }

  describe("Result Panel media", () => {
    const media = [
      { id: "still", type: "image", trigger: "result", url: "https://example.org/one.jpg", caption: "Author interpretation" },
      { id: "clip", type: "video", trigger: "result", url: "https://example.org/two.mp4", transcript: "Private note" },
      { id: "poster", type: "image", trigger: "result", url: "https://example.org/three.jpg" },
      { id: "other", type: "image", trigger: "auto", url: "https://example.org/unrelated.jpg" },
    ];
    const cards = [
      { id: "scope1", title: "Initial endoscopy", content: "", mediaIds: ["still", "still"] },
      { id: "scope2", title: "Endoscopy #2", content: "Observation: Follow-up view", availableFromStage: 3, mediaIds: ["clip", "poster"] },
    ];

    it("releases only the selected occurrence, keeps media-only results and renders both kinds", async () => {
      const first = await lookup(cards, [], ["scope1"], "", [], { media });
      expect(first.items).toHaveLength(1);
      expect(first.items[0].media).toEqual([{ id: "still", type: "image", url: media[0].url }]);
      expect(first.items[0].simulated).not.toBe(true);
      expect(JSON.stringify(first)).not.toMatch(/two\.mp4|unrelated|Author interpretation/);
      const locked = await lookup(cards, ["Endoscopy #2"], [], "", [], { media });
      expect(locked.items).toEqual([]);
      expect(locked.blockedByStage).toContain("Endoscopy #2");
      const second = await lookup(cards, [], ["scope2"], "", [], { media, stageIndex: 3 });
      expect(second.items.some(i => i.value === "Follow-up view")).toBe(true);
      expect(second.items.flatMap(i => i.media?.map(m => m.id) ?? [])).toEqual(["clip", "poster"]);
      expect(JSON.stringify(second)).not.toMatch(/one\.jpg|Private note|unrelated/);
      expect(second.items.some(i => i.simulated)).toBe(false);
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { TestResultsPanel } = await import("@/features/live/components/test-results-panel");
      const findings = [...first.items, ...second.items].map(item => ({ ...item, revealedAt: 1 }));
      const el = document.createElement("div");
      el.innerHTML = renderToStaticMarkup(<TestResultsPanel findings={findings} defaultOpen />);
      expect(el.querySelectorAll("img")).toHaveLength(2);
      expect(el.querySelector("video[controls]")?.getAttribute("src")).toBe(media[1].url);
      expect(el.querySelector("video")?.closest("section")).not.toBe(el.querySelector("img")?.closest("section"));
    });

    it("keeps an ultrasound image available for interpretation without generating a written normal", async () => {
      const scan = { id: "ultrasound", title: "Ultrasound", content: "", mediaIds: ["still"] };
      const result = await lookup([scan], ["Ultrasound"], [], "", [], { media });
      expect(result.items).toHaveLength(1);
      expect(result.items[0].value).toBe("Review the attached media.");
      expect(result.items[0].media?.[0].id).toBe("still");
      expect(result.items[0].simulated).not.toBe(true);
    });

    it("does not add the next endoscopy when the tool supplies the same request by ID and name", async () => {
      const first = await lookup(cards, [], ["scope1"], "", [], { media, stageIndex: 3 });
      const again = await lookup(cards, ["Endoscopy"], ["scope1"], "", [],
        { media, stageIndex: 3, revealedFindings: first.items });
      expect(again.items.flatMap(i => i.media?.map(m => m.id) ?? [])).toEqual(["still"]);
      const next = await lookup(cards, ["Endoscopy"], [], "", [],
        { media, stageIndex: 3, revealedFindings: first.items });
      expect(next.items.flatMap(i => i.media?.map(m => m.id) ?? [])).toEqual(["clip", "poster"]);
    });

    it("holds written findings and the clip together when the procedure is premature", async () => {
      const held = await lookup(cards, [], ["scope2"], "", [], { media, workup: true, stageIndex: 3 });
      expect(held.items).toHaveLength(0);
      expect(held.heldForWorkup).toHaveLength(1);
      expect(JSON.stringify(held)).not.toContain("two.mp4");
    });

    it("keeps unreleased assets out of workup holds, unrelated requests and the general library", async () => {
      const held = await lookup(cards, [], ["scope1"], "", [], { media, workup: true });
      expect(held.heldForWorkup).toHaveLength(1);
      expect(held.items).toHaveLength(0);
      expect(JSON.stringify(held)).not.toContain("one.jpg");
      const different = await lookup(cards, ["FWEC"], [], "", [], { media });
      expect(JSON.stringify(different)).not.toContain("example.org");
      const mapped = mapDbCaseToCase({ id: "example", media, settings: withStructuredFindings({}, cards) });
      expect(mapped.media?.map(item => item.id)).toEqual(["other"]);
      expect(mapped.structuredFindings?.[1].mediaIds).toEqual(["clip", "poster"]);
    });

    it("does not send a missing, restricted, unsafe or unrelated file or replace it with a simulated normal", async () => {
      const result = await lookup([cards[0]], [], ["scope1"], "", [], { media: [
        { ...media[0], url: "javascript:invalid" }, media[3],
      ] });
      expect(result.items).toMatchObject([{ value: "Attachment unavailable." }]);
      expect(JSON.stringify(result)).not.toMatch(/javascript|unrelated/);
      expect(result.items[0].simulated).not.toBe(true);
      const restricted = await lookup([cards[0]], [], ["scope1"], "", [], { media: [
        { ...media[0], stage: { roleKey: "owner" } },
      ] });
      expect(restricted.items[0].media).toBeUndefined();
    });
  });

  const faecal = [
    { id: "fwec", title: "FWEC", content: "FWEC: 150 strongyle epg" },
    { id: "baermann", title: "Baermann", content: "Lab report: larvae detected" },
  ];

  it.each([["fwec", "Baermann"], ["baermann", "FWEC"]])("keeps authored results for mixed %s and %s", async (id, name) => {
    const { items } = await lookup(faecal, [name], [id]);
    expect(items.map(i => i.value).sort()).toEqual(["150 strongyle epg", "larvae detected"]);
    expect(items.some(i => i.simulated)).toBe(false);
  });

  it("does not simulate a locked named test alongside an unlocked ID", async () => {
    const result = await lookup([faecal[0], { ...faecal[1], availableFromStage: 3 }], ["Baermann"], ["fwec"]);
    expect(result.blockedByStage).toContain("Baermann");
    expect(result.items.map(i => i.value)).toEqual(["150 strongyle epg"]);
  });

  const cbc = { id: "cbc", title: "Haematology", content: "", rows: [
    { label: "WBC", value: "10.8 × 10⁹/L", referenceRange: "5.0–10.0 × 10⁹/L" },
  ] };

  it("honours a panel lock even for general bloodwork", async () => {
    const result = await lookup([{ ...cbc, availableFromStage: 3 }], ["Bloodwork"]);
    expect(result.blockedByStage).toContain("Haematology");
    expect(result.items.some(i => i.panelId === "haematology")).toBe(false);
    expect(result.items.some(i => i.panelId === "biochemistry")).toBe(true);
  });

  it("keeps the actual structured range and abnormal flag", async () => {
    const { items } = await lookup([cbc], [], ["cbc"]);
    expect(items.find(i => i.label === "WBC")).toMatchObject({ ...cbc.rows[0], abnormalFlag: "high" });
  });

  const respiratoryPcr = [
    { id: "strangles_pcr", title: "Strangles PCR", content: "Streptococcus equi (Ct value): 24.5" },
    { id: "ehv_pcr", title: "EHV-1/4 PCR", content: "Result: Negative" },
    { id: "influenza_pcr", title: "Equine Influenza PCR", content: "Result: Negative" },
  ];

  it.each([
    ["nasopharyngeal swab for Streptococcus equi PCR", ""],
    ["respiratory panel", ""],
    ["Can we run a PCR?", ""],
    ["PCR", ""],
    ["EHV PCR", ""],
    ["", "influenza_pcr"],
  ])("releases one authored respiratory PCR panel for %s %s", async (test, id) => {
    const cards = [
      ...respiratoryPcr,
      { id: "guttural_pcr", title: "Guttural pouch Streptococcus equi PCR", content: "Result: Other specimen" },
      { id: "ct", title: "CT scan", content: "Result: Imaging report" },
      { id: "culture", title: "Nasal swab culture", content: "Result: Culture report" },
    ];
    const { items } = await lookup(cards, test ? [test] : [], id ? [id] : []);
    const findings = items.map(item => ({ ...item, revealedAt: 1, stageIndex: 1 }));
    const panels = groupFindingsIntoPanels(findings);
    expect(panels.map(p => [p.title, p.tabLabel])).toEqual([["PCR", "PCR"]]);
    expect(items.map(i => [i.label, i.value])).toEqual([
      ["Streptococcus equi (Ct value)", "24.5"], ["EHV-1/4 PCR", "Negative"], ["Equine Influenza PCR", "Negative"],
    ]);
    expect(items.some(i => i.simulated)).toBe(false);
  });

  it("keeps Ct under PCR in the rendered panel and real CT imaging separate", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { TestResultsPanel } = await import("@/features/live/components/test-results-panel");
    const cards = [{ id: "swab", title: "Nasopharyngeal swab PCR", content: "",
      rows: [{ label: "S. equi (Ct)", value: "25" }, { label: "EHV", value: "Negative" }, { label: "Influenza", value: "Negative" }] }];
    const { items } = await lookup(cards, [], ["swab"]);
    const el = document.createElement("div");
    const findings = items.map(item => ({ ...item, revealedAt: 1, stageIndex: 1 }));
    el.innerHTML = renderToStaticMarkup(<TestResultsPanel findings={findings} defaultOpen />);
    expect(el.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(el.textContent).toContain("PCR");
    expect(el.textContent).toContain("S. equi (Ct)");
    expect(el.textContent).toContain("25");
    expect(classifyFindingPanel({ label: "CT scan", source: "diagnostic" }).title).toBe("CT");
    expect(classifyFindingPanel({ label: "Ct value", source: "diagnostic" }).title).toBe("PCR");
    expect(classifyFindingPanel({ label: "Serology", source: "diagnostic" }).title).toBe("Serology");
  });

  it("keeps the first and repeat PCR panels separate and respects stage locks", async () => {
    const repeat = respiratoryPcr.map(card => ({
      ...card, id: card.id + "_2", title: card.title + " #2", availableFromStage: 3,
    }));
    const cards = [...respiratoryPcr, ...repeat];
    const early = await lookup(cards, ["respiratory panel #2"]);
    expect(early.items).toEqual([]);
    expect(early.blockedByStage).toContain("Strangles PCR #2");
    const initial = await lookup(cards, ["PCR"]);
    expect(initial.items.map(i => i.category)).toEqual(respiratoryPcr.map(b => b.title));
    const later = await lookup(cards, [], ["ehv_pcr_2"], "", [], { stageIndex: 3 });
    expect(later.items.map(i => i.category)).toEqual(repeat.map(b => b.title));
    expect(later.items.map(i => i.panelTitle)).toEqual(["PCR #2", "PCR #2", "PCR #2"]);
  });

  it("keeps the other rows of a swab with a Ct measurement under PCR", async () => {
    const swab = { id: "swab", title: "Initial nasopharyngeal swab", content: "",
      rows: [{ label: "S. equi (Ct)", value: "25" }, { label: "EHV", value: "Negative" }, { label: "Influenza", value: "Negative" }] };
    const { items } = await lookup([swab], ["respiratory panel"]);
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR"]);
  });

  it("does not release the respiratory screen for a different specimen or a CT scan", async () => {
    const cards = [...respiratoryPcr,
      { id: "guttural_pcr", title: "Guttural pouch PCR", content: "Result: Other specimen" },
      { id: "ct", title: "CT scan", content: "Result: Imaging report" },
    ];
    const other = await lookup(cards, ["Guttural pouch PCR"]);
    expect(other.items.map(i => i.value)).toEqual(["Other specimen"]);
    const scan = await lookup(cards, ["CT scan"]);
    expect(scan.items.map(i => i.panelTitle)).toEqual(["CT"]);
  });

  it("does not substitute an earlier PCR panel when the tool echoes a locked report ID", async () => {
    const repeat = respiratoryPcr.map(card => ({
      ...card, id: card.id + "_2", title: card.title + " #2", availableFromStage: 3,
    }));
    const locked = await lookup([...respiratoryPcr, ...repeat], ["PCR"], ["ehv_pcr_2"]);
    expect(locked.items).toEqual([]);
  });

  it("retains the pathogen on separate reports that all use Ct value as their row label", async () => {
    const cards = respiratoryPcr.map((card, i) => ({ ...card, content: "Ct value: " + (20 + i) }));
    const { items } = await lookup(cards, ["PCR"]);
    expect(items.map(i => i.value)).toEqual(["20", "21", "22"]);
    expect(items.map(i => i.label)).toEqual(cards.map(c => c.title + " (Ct value)"));
  });

  const combinedSwab = {
    id: "swab", title: "Nasopharyngeal swab", content: "",
    rows: [
      { label: "Streptococcus equi (Ct value)", value: "24.5" },
      { label: "Influenza", value: "Negative" },
      { label: "EHV-1/4", value: "Negative" },
      { label: "Bacterial culture", value: "Culture report" },
    ],
  };

  it.each(["Nasopharyngeal swab", "Nasopharyngeal swab PCR and culture"])(
    "shows only three PCR rows from a mixed report titled %s", async title => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { TestResultsPanel } = await import("@/features/live/components/test-results-panel");
      const { items } = await lookup([{ ...combinedSwab, title }], ["PCR"], ["swab"], "", [], { workup: true });
      const findings = items.map(item => ({ ...item, revealedAt: 1, stageIndex: 1 }));
      const el = document.createElement("div");
      el.innerHTML = renderToStaticMarkup(<TestResultsPanel findings={findings} defaultOpen />);
      expect(el.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
      expect(el.querySelector("h3")?.textContent).toContain("PCR");
      expect(el.querySelectorAll("tbody tr")).toHaveLength(3);
      expect(el.textContent).not.toMatch(/culture|bacteriology/i);
      const panels = groupFindingsIntoPanels(items.map(item => ({ ...item, revealedAt: 1 })));
      expect(panels.map(p => p.tabLabel)).toEqual(["PCR"]);
      expect(panels[0].items.map(i => i.label).sort()).toEqual(combinedSwab.rows.slice(0, 3).map(r => r.label).sort());
    },
  );

  it("releases culture separately or alongside PCR only when requested", async () => {
    const culture = await lookup([combinedSwab], ["Culture"], ["swab"]);
    expect(culture.items.map(i => [i.panelTitle, i.value])).toEqual([["Bacteriology", "Culture report"]]);
    const both = await lookup([combinedSwab], ["PCR", "Culture"], ["swab"]);
    expect(both.items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR", "Bacteriology"]);
  });

  it("honours the student's PCR request if the nurse tool adds a culture ID", async () => {
    const cards = [...respiratoryPcr, { id: "culture", title: "Bacteriology", content: "Result: Culture report", mediaIds: ["plate"] }];
    const { items } = await lookup(cards, ["PCR", "Culture"], ["strangles_pcr", "culture"], "", [],
      { studentRequest: "Please send a nasopharyngeal swab for Strep equi PCR",
        media: [{ id: "plate", type: "image", trigger: "result", url: "https://example.org/culture.jpg" }] });
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR"]);
  });

  it("keeps separate EHV targets together and does not treat nasal discharge as a discharge timepoint", async () => {
    const card = { ...combinedSwab, title: "Nasal discharge swab PCR", rows: [
      ...combinedSwab.rows.slice(0, 2), { label: "EHV-1", value: "Negative" }, { label: "EHV-4", value: "Negative" },
    ] };
    const { items } = await lookup([card], [], ["swab"]);
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR", "PCR"]);
  });

  it("does not infer a culture order from a shared report ID alone", async () => {
    const { items } = await lookup([{ ...combinedSwab, title: "Nasopharyngeal swab PCR and culture" }], [], ["swab"]);
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR"]);
  });

  it("recognises a swab with Ct in the authored value and no PCR in its title", async () => {
    const swab = { ...combinedSwab, rows: [
      { label: "S. equi", value: "Positive (Ct 24.5)" }, ...combinedSwab.rows.slice(1),
    ] };
    const { items } = await lookup([swab], ["nasopharyngeal swab for PCR"]);
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR"]);
    expect(items[0].value).toBe("Positive (Ct 24.5)");
  });

  it("accepts culture alone by name on a mixed swab without an ID", async () => {
    const { items } = await lookup([combinedSwab], ["nasopharyngeal swab for culture"]);
    expect(items.map(i => i.value)).toEqual(["Culture report"]);
  });

  it("keeps separate EHV-1 and EHV-4 cards with the same respiratory sample", async () => {
    const cards = [respiratoryPcr[0], respiratoryPcr[2],
      { id: "ehv1", title: "EHV-1 PCR", content: "Result: Negative" },
      { id: "ehv4", title: "EHV-4 PCR", content: "Result: Negative" },
    ];
    const { items } = await lookup(cards, [], ["strangles_pcr"]);
    expect(items.map(i => i.panelTitle)).toEqual(["PCR", "PCR", "PCR", "PCR"]);
  });

  it("keeps PCR reports distinct with stable identities across requests", async () => {
    const cards = [
      { id: "strangles_pcr", title: "Strangles PCR", content: "Result: Positive" },
      { id: "ehv_pcr", title: "EHV-1/4 PCR", content: "Result: Negative" },
    ];
    const { items } = await lookup(cards, [], cards.map(c => c.id));
    expect(items.map(i => [i.label, i.value])).toEqual([["Strangles PCR", "Positive"], ["EHV-1/4 PCR", "Negative"]]);
    for (const [index, card] of cards.entries()) {
      const single = await lookup(cards, [], [card.id]);
      expect(single.items.map(i => i.key)).toEqual([items[index].key]);
    }
  });

  it("shows only the authored submandibular lymphnodes finding in the Result Panel", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { TestResultsPanel } = await import("@/features/live/components/test-results-panel");
    const label = "Palpation of submandibular lymphnodes";
    const value = "~1-2 inches in size";
    const { items } = await lookup([], [], [], `- ${label}: ${value}`, ["submandibular lymph nodes"]);
    const findings = items.map(item => ({ ...item, revealedAt: 1, stageIndex: 1 }));
    const el = document.createElement("div");
    el.innerHTML = renderToStaticMarkup(<TestResultsPanel findings={findings} defaultOpen />);
    expect([...el.querySelectorAll("tbody tr")].map(row => [
      row.querySelector("th")?.textContent, row.querySelector("td span")?.textContent,
    ])).toEqual([[label, value]]);
    expect(items[0].simulated).not.toBe(true);
  });

  it.each(["Lymphnodes", "Lymph node", "Lymph-node", "Submandibular nodes", "Retropharyngeal lymphnode"])(
    "keeps the authored %s while still supplying a different missing parameter",
    async label => {
      const { items } = await lookup([], [], [], `- ${label}: Enlarged`, ["lymph_nodes", "gut_sounds"]);
      expect(items.filter(i => !i.simulated).map(i => i.value)).toEqual(["Enlarged"]);
      expect(items.filter(i => i.simulated).map(i => i.label)).toEqual(["Gut sounds"]);
    },
  );

  it("keeps a submandibular pulse separate from the requested lymph nodes", async () => {
    const exam = "- Submandibular pulse: Strong\n- Submandibular lymphnodes: Enlarged";
    const { items } = await lookup([], [], [], exam, ["lymph_nodes"]);
    expect(items.map(item => item.value)).toEqual(["Enlarged"]);
  });

  it("still supplies the normal lymph node fallback when no nodes were recorded", async () => {
    const { items } = await lookup([], [], [], "- Heart rate: 44 bpm", ["lymph_nodes"]);
    expect(items).toMatchObject([{ label: "Lymph nodes", simulated: true }]);
  });

  it("isolates gut sounds from palpation and avoids a contradictory simulated normal", async () => {
    const exam = "- Gut sounds: Absent in all quadrants\n- Abdominal palpation: Unremarkable";
    const gut = await lookup([], [], [], exam, ["gut_sounds"]);
    expect(gut.items.map(i => i.value)).toEqual(["Absent in all quadrants"]);
    const palpation = await lookup([], [], [], exam, ["abdomen"]);
    expect(palpation.items.map(i => i.value)).toEqual(["Unremarkable"]);
    const missing = await lookup([], [], [], "Heart rate: 44 bpm", ["gut_sounds"]);
    expect(missing.items).toMatchObject([{ label: "Gut sounds", simulated: true }]);
  });

  it("preserves punctuation in strict lines and splits legacy values once", async () => {
    const value = "Pink - slightly tacky; timing: 12:30, pulse: unchanged";
    const exam = "- Mucous membranes: " + value + "\nHeart rate 48 bpm";
    const { items } = await lookup([], [], [], exam, ["mucous_membranes", "heart_rate"]);
    expect(items.map(i => [i.label, i.value])).toEqual([["Mucous membranes", value], ["Heart rate", "48 bpm"]]);
  });

  it("renders separate parameter and result cells with no unrequested rows", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { TestResultsPanel } = await import("@/features/live/components/test-results-panel");
    const exam = "Heart rate 48 bpm\nMucous membranes pink and moist\n- Temperature: 38.4 °C";
    const { items } = await lookup([], [], [], exam, ["heart_rate", "mucous_membranes"]);
    const findings = items.map(item => ({ ...item, revealedAt: 1, stageIndex: 1 }));
    const el = document.createElement("div");
    el.innerHTML = renderToStaticMarkup(<TestResultsPanel findings={findings} defaultOpen />);
    const rows = [...el.querySelectorAll("tbody tr")];
    expect(rows.map(row => row.querySelector("th")?.textContent)).toEqual(["Heart rate", "Mucous membranes"]);
    expect(rows[0].querySelector("td span")?.textContent).toBe("48 bpm");
    expect(rows[1].querySelector("td span")?.textContent).toBe("pink and moist");
  });

  it("does not introduce a normal gut finding from the old abdomen tool argument", async () => {
    const exam = JSON.stringify({ "Gut sounds": "Absent in all quadrants" });
    const gut = await lookup([], [], [], exam, ["gut_sounds"]);
    expect(gut.items.map(i => i.value)).toEqual(["Absent in all quadrants"]);
    const palpation = await lookup([], [], [], exam, ["abdomen"]);
    expect(palpation.items.some(i => /borborygmi|present in all/i.test(i.value))).toBe(false);
  });

  it("removes a repeated FWEC prefix in the value only", async () => {
    const { items } = await lookup([{ ...faecal[0], rows: [{ label: "FWEC", value: "FWEC: 150 strongyle epg" }] }], [], ["fwec"]);
    expect(items.map(i => i.value)).toEqual(["150 strongyle epg"]);
  });

  it("1. Generates educator-agreed normal defaults for unauthored specialised tests and 100%-summed TW/BAL/Peritoneal cytology differentials", async () => {
    const equineNurse = {
      speciesKey: DEFAULT_EQUINE_NURSE.species_key,
      vitalReferenceRanges: DEFAULT_EQUINE_NURSE.vital_reference_ranges,
      labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
    };

    // Direct helper checks for every specialised modality
    expect(simulateSpecialisedNormalFinding({ diagKey: "bacteriology" })).toMatchObject({
      label: "Bacteriology",
      value: "No bacteria grown",
      category: "Bacteriology",
    });
    for (const modality of ["endoscopy", "xray", "ultrasound", "scintigraphy", "mri", "ct", "biopsy"] as const) {
      expect(simulateSpecialisedNormalFinding({ diagKey: modality })?.value).toBe(
        "WNL / no abnormality present",
      );
    }
    expect(simulateSpecialisedNormalFinding({ diagKey: "fwec" })).toMatchObject({
      label: "Faecal worm egg count",
      value: "50 epg",
      referenceRange: "< 200 epg",
    });
    expect(simulateSpecialisedNormalFinding({ diagKey: "pcr_serology", userText: "Strangles PCR" })).toMatchObject({
      label: "Strangles PCR",
      value: "Negative",
    });
    expect(simulateSpecialisedNormalFinding({ diagKey: "baermann" })).toMatchObject({
      label: "Baermann test",
      value: "Negative (no larvae detected)",
    });

    // Unauthored TW, BAL, and Peritoneal Fluid differentials stay inside species ranges AND sum to exactly 100%
    for (const [diagKey, expectedCategory] of [
      ["tracheal_wash", "Tracheal Wash"],
      ["bal", "Bronchoalveolar Lavage (BAL)"],
      ["peritoneal_fluid", "Peritoneal Fluid"],
    ] as const) {
      const sim = resolveUnrecordedWithNormalSimulation({
        caseId: `case-fluid-${diagKey}`,
        speciesKey: "equine",
        nurse: equineNurse,
        userText: expectedCategory,
        existingItems: [],
        unrecordedLabels: [],
        requestedPhysKeys: [],
        requestedDiagKeys: [diagKey],
        isGeneralBloodwork: false,
        physAllowed: false,
        diagAllowed: true,
      });

      const pctRows = sim.simulatedItems.filter(
        (it) => it.category === expectedCategory && /%/.test(it.value),
      );
      expect(pctRows.length).toBeGreaterThanOrEqual(5);
      let sum = 0;
      for (const row of pctRows) {
        const val = Number(row.value.match(/^(\d+(?:\.\d+)?)\s*%/)?.[1]);
        const rangeMatch = row.referenceRange?.match(/^(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*%/);
        expect(Number.isFinite(val)).toBe(true);
        expect(rangeMatch).toBeTruthy();
        const lo = Number(rangeMatch![1]);
        const hi = Number(rangeMatch![2]);
        expect(val).toBeGreaterThanOrEqual(lo);
        expect(val).toBeLessThanOrEqual(hi);
        sum += val;
      }
      expect(sum).toBe(100);
    }

    // End-to-end POST /api/live/findings for unauthored Bacteriology, FWEC, MRI, Biopsy, Strangles PCR, TW
    const db = makeMockDb({
      id: "case-defaults-1",
      title: "Catalina",
      species: "equine",
      difficulty: "Hard",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Dull demeanour",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        [
          {
            id: "thoracic_radiography",
            title: "Thoracic Radiography",
            content: "Deferred — not indicated at this stage.",
          },
        ],
      ),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-defaults-1",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Please run bacteriology, FWEC, MRI, biopsy, Strangles PCR, and a tracheal wash",
          latestUserText: "Please run bacteriology, FWEC, MRI, biopsy, Strangles PCR, and a tracheal wash",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      items: Array<{ label: string; value: string; panelId?: string; referenceRange?: string; abnormalFlag?: string }>;
      notRecorded: string[];
    };
    expect(data.notRecorded).toEqual([]);
    expect(data.items.find((i) => i.panelId === "microbiology")?.value).toBe("No bacteria grown");
    expect(data.items.find((i) => i.panelId === "fwec")).toMatchObject({
      label: "Faecal worm egg count",
      value: "50 epg",
      referenceRange: "< 200 epg",
      abnormalFlag: "normal",
    });
    expect(data.items.find((i) => i.panelId === "mri")?.value).toBe("WNL / no abnormality present");
    expect(data.items.find((i) => i.panelId === "biopsy")?.value).toBe("WNL / no abnormality present");
    expect(data.items.find((i) => i.panelId === "pcr_serology")?.value).toBe("Negative");

    const twPctSum = data.items
      .filter((i) => i.panelId === "tracheal_wash" && /%/.test(i.value))
      .reduce((acc, i) => acc + Number(i.value.match(/^(\d+)/)?.[1] ?? 0), 0);
    expect(twPctSum).toBe(100);

    // Explicit authored Deferred block ALWAYS takes precedence over simulated WNL when directly requested
    const radRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-defaults-1",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Thoracic radiography",
          latestUserText: "Thoracic radiography",
        }),
      }),
    );
    const radData = (await radRes.json()) as { items: Array<{ value: string }> };
    expect(radData.items).toHaveLength(1);
    expect(radData.items[0].value).toMatch(/deferred/i);

    // Reconciler never alters authored (non-simulated) rows
    const authoredBal = [
      { label: "Macrophage %", value: "28%", source: "diagnostic" as const, category: "BAL", referenceRange: "30–60%", simulated: false },
      { label: "Eosinophil %", value: "18%", source: "diagnostic" as const, category: "BAL", referenceRange: "0–2%", simulated: false },
    ];
    reconcileFluidDifferentialPercentagesTo100(authoredBal);
    expect(authoredBal[0].value).toBe("28%");
    expect(authoredBal[1].value).toBe("18%");
  });

  it("2. Hides 'Initial' spoiler wording from students, labels subsequent swabs '#2', and enforces optional availableFromStage gating", async () => {
    expect(stripInitialQualifierForStudent("Initial nasopharyngeal swab")).toBe("Nasopharyngeal swab");
    expect(stripInitialQualifierForStudent("Baseline biochemistry")).toBe("Biochemistry");
    expect(stripInitialQualifierForStudent("First FWEC")).toBe("FWEC");
    expect(stripInitialQualifierForStudent("pH")).toBe("pH");
    expect(stripInitialQualifierForStudent("aPTT")).toBe("aPTT");

    const panels = groupFindingsIntoPanels([
      {
        key: "swab1",
        label: "Initial nasopharyngeal swab",
        value: "Positive for S. equi",
        source: "diagnostic",
        category: "Initial nasopharyngeal swab",
        revealedAt: 100,
      },
      {
        key: "swab2",
        label: "Second nasopharyngeal swab",
        value: "Negative for S. equi",
        source: "diagnostic",
        category: "Second nasopharyngeal swab",
        revealedAt: 200,
      },
    ]);
    expect(panels.map((p) => p.title)).toEqual(["Nasopharyngeal swab", "Nasopharyngeal swab #2"]);
    expect(panels.map((p) => p.tabLabel)).toEqual(["Nasopharyngeal swab", "Nasopharyngeal swab #2"]);
    expect(panels[0].items[0].label).toBe("Nasopharyngeal swab");
    expect(panels[1].items[0].label).toBe("Nasopharyngeal swab #2");

    // Structured blocks preserve optional availableFromStage
    const blocks: StructuredFindingBlock[] = normalizeStructuredFindings([
      {
        id: "initial_nasopharyngeal_swab",
        title: "Initial nasopharyngeal swab",
        content: "Streptococcus equi PCR: Positive",
        availableFromStage: 1,
      },
      {
        id: "nasopharyngeal_swab_2",
        title: "Nasopharyngeal swab #2",
        content: "Streptococcus equi PCR: Negative",
        availableFromStage: 3,
      },
    ]);
    expect(blocks[0].availableFromStage).toBe(1);
    expect(blocks[1].availableFromStage).toBe(3);
    expect(isStructuredBlockAvailableAtStage(blocks[0], 1)).toBe(true);
    expect(isStructuredBlockAvailableAtStage(blocks[1], 1)).toBe(false);
    expect(isStructuredBlockAvailableAtStage(blocks[1], 3)).toBe(true);

    // Nurse tool enum hides stage-locked future card AND strips "Initial" from catalog display
    const stage2Tools = buildNurseFindingsToolDeclarations({
      personaRoleKey: "veterinary-nurse",
      structuredFindings: blocks,
      stagePermissions: { allowPhysical: true, allowDiagnostics: true },
      currentStageIndex: 1,
    });
    const decl = stage2Tools?.[0]?.functionDeclarations[0];
    expect(decl?.parameters.properties?.report_ids?.items?.enum).toEqual(["initial_nasopharyngeal_swab"]);
    expect(decl?.description).toContain("Nasopharyngeal swab");
    expect(decl?.description).not.toContain("Initial nasopharyngeal swab");

    // End-to-end stage gating in /api/live/findings
    const db = makeMockDb({
      id: "case-strangles-1",
      title: "Catalina",
      species: "equine",
      difficulty: "Hard",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Strangles suspect",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        blocks,
      ),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
    const { POST } = await import("@/app/api/live/findings/route");

    // Stage 2 (stageIndex 1): asking for nasopharyngeal swab reveals ONLY the first swab without "Initial"
    const resStage2 = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-strangles-1",
          stageId: "st-2",
          stageType: "laboratory",
          stageIndex: 1,
          personaRoleKey: "veterinary-nurse",
          userText: "Can I take a nasopharyngeal swab?",
          latestUserText: "Can I take a nasopharyngeal swab?",
        }),
      }),
    );
    const dataStage2 = (await resStage2.json()) as {
      items: Array<{ label: string; value: string; panelTitle?: string; panelId?: string }>;
      blockedByStage: string[];
    };
    expect(dataStage2.items).toHaveLength(1);
    expect(dataStage2.items[0].value).toContain("Positive");
    expect(dataStage2.items[0].panelTitle).not.toMatch(/\binitial\b/i);

    // Stage 2 asking explicitly for #2 reports blockedByStage and NEVER fabricates a normal Negative!
    const resStage2Locked = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-strangles-1",
          stageId: "st-2",
          stageType: "laboratory",
          stageIndex: 1,
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have nasopharyngeal swab #2?",
          latestUserText: "Can I have nasopharyngeal swab #2?",
        }),
      }),
    );
    const dataLocked = (await resStage2Locked.json()) as {
      items: Array<{ value: string }>;
      blockedByStage: string[];
    };
    expect(dataLocked.blockedByStage).toContain("Nasopharyngeal swab #2");
    expect(dataLocked.items).toHaveLength(0);

    // Stage 4 (stageIndex 3) with first swab already revealed: asking for nasopharyngeal swab advances cleanly to #2!
    const resStage4 = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-strangles-1",
          stageId: "st-4",
          stageType: "laboratory",
          stageIndex: 3,
          personaRoleKey: "veterinary-nurse",
          userText: "Let's take a nasopharyngeal swab",
          latestUserText: "Let's take a nasopharyngeal swab",
          revealedFindings: [
            {
              key: "diag:swab",
              label: dataStage2.items[0].label,
              source: "diagnostic",
              category: "Initial nasopharyngeal swab",
              panelId: dataStage2.items[0].panelId,
            },
          ],
        }),
      }),
    );
    const dataStage4 = (await resStage4.json()) as {
      items: Array<{ value: string; panelTitle?: string }>;
    };
    expect(dataStage4.items).toHaveLength(1);
    expect(dataStage4.items[0].value).toContain("Negative");
    expect(dataStage4.items[0].panelTitle).toContain("#2");
  });

  it("3. StructuredFindingsEditor renders optional Available-from-stage selector and Initial student-label preview", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onChange = vi.fn();

    act(() => {
      root.render(
        <StructuredFindingsEditor
          blocks={[
            {
              id: "initial_nasopharyngeal_swab",
              title: "Initial nasopharyngeal swab",
              content: "S. equi PCR: Positive",
            },
          ]}
          stages={[
            { index: 0, title: "History & Physical Exam" },
            { index: 1, title: "Initial Diagnostics" },
            { index: 2, title: "Biosecurity & Follow-up" },
          ]}
          onChange={onChange}
        />,
      );
    });

    expect(container.textContent).toContain("Student-facing label: Nasopharyngeal swab");
    const select = container.querySelector<HTMLSelectElement>("#finding-stage-0");
    expect(select).not.toBeNull();
    expect(select?.value).toBe("");
    expect(select?.options.length).toBe(4);

    act(() => {
      if (select) {
        select.value = "2";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "initial_nasopharyngeal_swab",
        availableFromStage: 2,
      }),
    ]);

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("4. Case Knowledge Base stores pasted notes + uploaded docs, renders editor, injects into Tutor & Feedback ONLY (never Nurse/Owner), and preserves DISCLAIMER_SUPPRESSION", async () => {
    const settings = withCaseKnowledgeBase(
      { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
      {
        text: "BEVA Strangles consensus: perform guttural pouch endoscopy and lavage to screen silent carriers.",
        documents: [
          {
            id: "doc_1",
            fileName: "beva-strangles-guidelines.pdf",
            content: "Three consecutive negative nasopharyngeal swabs or one negative bilateral guttural pouch lavage.",
          },
        ],
      },
    );

    const readBack = readCaseKnowledgeBase(settings);
    expect(readBack.text).toContain("BEVA Strangles consensus");
    expect(readBack.documents).toHaveLength(1);
    expect(readBack.documents[0].fileName).toBe("beva-strangles-guidelines.pdf");

    const formatted = formatCaseKnowledgeBaseForPrompt(settings);
    expect(formatted).toContain("Educator Reference Notes:");
    expect(formatted).toContain("Reference Document (beva-strangles-guidelines.pdf):");

    const mappedCase = mapDbCaseToCase({
      id: "case-kb-1",
      title: "Catalina",
      species: "Equine",
      settings,
    });
    expect(mappedCase.knowledgeBase).toContain("BEVA Strangles consensus");

    // Tutor receives CASE KNOWLEDGE BASE; Nurse & Owner NEVER receive it; DISCLAIMER_SUPPRESSION stays intact
    const stage: Stage = {
      id: "st-2",
      title: "Diagnostic Planning",
      description: "Plan strangles diagnostics",
      role: "veterinarian",
      completed: false,
      settings: { allow_physical: true, allow_diagnostics: true },
    };
    const caseItem: Case = {
      ...mappedCase,
      difficulty: "Medium",
      selectedPersonaRoles: ["owner", "veterinarian", "veterinary-nurse"],
    };

    const tutorPrompt = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    }).systemInstruction;
    const nursePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "veterinary-nurse",
    }).systemInstruction;
    const ownerPrompt = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "owner",
    }).systemInstruction;

    expect(tutorPrompt).toContain("CASE KNOWLEDGE BASE");
    expect(tutorPrompt).toContain("guttural pouch endoscopy");
    expect(tutorPrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt).not.toContain("CASE KNOWLEDGE BASE");
    expect(nursePrompt).not.toContain("BEVA Strangles consensus");
    expect(ownerPrompt).not.toContain("CASE KNOWLEDGE BASE");
    expect(ownerPrompt).not.toContain("BEVA Strangles consensus");

    // Live Feedback & Overall Feedback both inject CASE KNOWLEDGE BASE into Gemini prompt
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";
    try {
      const db = makeMockDb({
        id: "case-kb-1",
        title: "Catalina",
        species: "equine",
        settings,
      });
      mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

      const { POST: postLiveFeedback } = await import("@/app/api/live/feedback/route");
      const fbRes = await postLiveFeedback(
        new Request("http://localhost/api/live/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-kb-1",
            attemptId: "att-1",
            transcript: [
              { speaker: "user", text: "Let's do a nasopharyngeal swab and isolate the mare.", timestamp: 1 },
              { speaker: "persona", roleKey: "veterinarian", text: "Good thought — how would you screen carriers?", timestamp: 2 },
            ],
          }),
        }),
      );
      expect(fbRes.status).toBe(200);
      const livePromptArg = mockGenerateGeminiText.mock.calls[0]?.[0]?.prompt as string;
      expect(livePromptArg).toContain("CASE KNOWLEDGE BASE");
      expect(livePromptArg).toContain("beva-strangles-guidelines.pdf");

      mockGenerateGeminiText.mockClear();
      const { POST: postOverallFeedback } = await import("@/app/api/overall-feedback/route");
      const overallRes = await postOverallFeedback(
        new Request("http://localhost/api/overall-feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-kb-1",
            messages: [
              { role: "user", content: "I will isolate the horse and test for S. equi." },
              { role: "assistant", personaRoleKey: "veterinarian", content: "Explain your carrier protocol." },
            ],
          }),
        }),
      );
      expect(overallRes.status).toBe(200);
      const overallPromptArg = mockGenerateGeminiText.mock.calls[0]?.[0]?.prompt as string;
      expect(overallPromptArg).toContain("CASE KNOWLEDGE BASE");
      expect(overallPromptArg).toContain("BEVA Strangles consensus");
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }

    // CaseKnowledgeBaseEditor UI: pasting text + uploading external document + removing document
    const mockFetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          fileName: "equine-strangles-consensus.pdf",
          text: "ACVIM consensus guidance on Streptococcus equi carrier clearance.",
          charCount: 65,
          truncated: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onRequestEdit = vi.fn();
    let latestKb = createEmptyCaseKnowledgeBase();

    function Wrapper() {
      const [kb, setKb] = React.useState(createEmptyCaseKnowledgeBase());
      latestKb = kb;
      return (
        <CaseKnowledgeBaseEditor
          value={kb}
          onChange={setKb}
          readOnly={false}
          onRequestEdit={onRequestEdit}
          authHeaders={{ Authorization: "Bearer test" }}
        />
      );
    }

    act(() => {
      root.render(<Wrapper />);
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("#case-knowledge-base-text");
    expect(textarea).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      nativeSetter?.call(textarea, "Always check biosecurity isolation.");
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(latestKb.text).toBe("Always check biosecurity isolation.");

    // Simulate document upload
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const fakePdf = new File(["pdf bytes"], "equine-strangles-consensus.pdf", { type: "application/pdf" });
    Object.defineProperty(fileInput!, "files", { value: [fakePdf], configurable: true });
    await act(async () => {
      fileInput!.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/cases/extract-document",
      expect.objectContaining({ method: "POST" }),
    );
    expect(latestKb.documents).toHaveLength(1);
    expect(latestKb.documents[0].fileName).toBe("equine-strangles-consensus.pdf");
    expect(container.textContent).toContain("equine-strangles-consensus.pdf");

    // Remove attached document
    const removeBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove document equine-strangles-consensus.pdf"]',
    );
    expect(removeBtn).not.toBeNull();
    act(() => {
      removeBtn!.click();
    });
    expect(latestKb.documents).toHaveLength(0);

    // Clearing all knowledge base removes key cleanly
    const clearedSettings = withCaseKnowledgeBase(settings, createEmptyCaseKnowledgeBase());
    expect(clearedSettings).not.toHaveProperty("knowledge_base");

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
