import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  computeStageElapsedRatio,
  extractSuggestedDurationsByTitle,
  formatElapsedClock,
  formatPacingStatusForPrompt,
  formatStageDurationBadge,
  formatStageTimerDisplay,
  getStagePacingMilestone,
  matchSuggestedMinutesForStage,
  parseLabeledStageDurationMinutesFromBody,
  parseStageDurationMinutesFromText,
  resolveCaseStageDurationsSeconds,
  resolveExplicitStageDurationSeconds,
  resolveTotalCaseDurationSeconds,
} from "@/features/stages/utils/stageTimer";
import { normalizeExtractedStages } from "@/features/stages/services/stageExtractor";
import { LiveControls } from "@/features/live/components/live-controls";
import { ProgressSidebar } from "@/features/chat/components/progress-sidebar";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

describe("stageTimer helpers & coughing horse 45-minute schedule", () => {
  const scheduleDoc = `
Session Timing Guide:
History and examination — 6 min
Initial investigations and haematology — 7 min
Faecal worm egg count — 6 min
Parasite life cycles and Baermann test — 5 min
Tracheal wash — 5 min
Bronchoalveolar lavage (BAL) — 4 min
Host–parasite immunology — 8 min
Case summary and follow-up — 4 min

Total — 45 min, including group discussion.
`;

  it("extracts all 8 stage durations from the uploaded document and skips the Total summary line", () => {
    const timings = extractSuggestedDurationsByTitle(scheduleDoc);
    expect(timings).toHaveLength(8);
    expect(timings.map((t) => t.minutes)).toEqual([6, 7, 6, 5, 5, 4, 8, 4]);
    expect(timings.reduce((sum, t) => sum + t.minutes, 0)).toBe(45);
  });

  it("matches extracted document timings onto normalized stages with timer_mode = 'suggested'", () => {
    const timings = extractSuggestedDurationsByTitle(scheduleDoc);
    const stages = normalizeExtractedStages(
      [
        { title: "History and examination", description: "Review history and exam" },
        { title: "Initial investigations and haematology", description: "Plan initial bloods" },
        { title: "Faecal worm egg count", description: "Interpret FWEC" },
        { title: "Parasite life cycles and Baermann test", description: "Discuss Dictyocaulus" },
        { title: "Tracheal wash", description: "Interpret tracheal wash" },
        { title: "Bronchoalveolar lavage (BAL)", description: "Interpret BAL" },
        { title: "Host–parasite immunology", description: "Discuss airway immunology" },
        { title: "Case summary and follow-up", description: "Summarize management" },
      ],
      ["veterinarian", "veterinary-nurse"],
      undefined,
      timings,
    );

    expect(stages.map((s) => s.settings.suggested_duration_minutes)).toEqual([6, 7, 6, 5, 5, 4, 8, 4]);
    expect(stages.map((s) => s.settings.time_limit_seconds)).toEqual([360, 420, 360, 300, 300, 240, 480, 240]);
    expect(stages.every((s) => s.settings.timer_mode === "suggested")).toBe(true);
  });

  it("parses inline minutes and resolves explicit stage duration cleanly", () => {
    expect(parseStageDurationMinutesFromText("History and examination — 6 min")).toBe(6);
    expect(matchSuggestedMinutesForStage("Bronchoalveolar lavage (BAL)", [{ title: "Bronchoalveolar lavage (BAL)", minutes: 4 }])).toBe(4);
    expect(resolveExplicitStageDurationSeconds({ title: "History and examination — 6 min", settings: {} })).toBe(360);
    expect(resolveExplicitStageDurationSeconds({ title: "History", settings: { suggested_duration_minutes: 7 } })).toBe(420);
    expect(resolveExplicitStageDurationSeconds({ title: "History", settings: {} })).toBeNull();
  });

  it("formats suggested pacing timer cleanly before 0 and continues gently into overtime past 0", () => {
    expect(formatStageTimerDisplay(360, "suggested")).toEqual({
      label: "Suggested time remaining for this stage",
      text: "06:00",
      isOvertime: false,
      isLow: false,
    });
    expect(formatStageTimerDisplay(-75, "suggested")).toEqual({
      label: "Over suggested stage time",
      text: "+01:15",
      isOvertime: true,
      isLow: false,
    });
    expect(formatStageTimerDisplay(90, "none")).toBeNull();
  });

  it("renders 'Suggested time remaining for this stage' in LiveControls and hides timer completely when mode is 'none'", () => {
    const baseProps = {
      status: "connected" as const,
      isRecording: false,
      isSpeaking: false,
      isTextMode: false,
      textInput: "",
      canAdvance: false,
      isMuted: false,
      showAdvanceHint: false,
      personas: [
        { roleKey: "veterinarian" as const, label: "VET", fallbackText: "VET", isActive: true },
        { roleKey: "veterinary-nurse" as const, label: "NURSE", fallbackText: "NUR", isActive: false },
      ],
      onToggleMic: vi.fn(),
      onSelectPersona: vi.fn(),
      onTextInputChange: vi.fn(),
      onSendText: vi.fn(),
      onAdvanceStage: vi.fn(),
      onEndSession: vi.fn(),
      onToggleMute: vi.fn(),
      onTogglePause: vi.fn(),
    };

    const suggestedHtml = renderToStaticMarkup(
      <LiveControls
        {...baseProps}
        timerMode="suggested"
        timerLabel="Suggested time remaining for this stage"
        elapsedTime="06:00"
        stageSecondsLeft={360}
      />,
    );
    expect(suggestedHtml).toContain("Suggested time remaining for this stage");
    expect(suggestedHtml).toContain("06:00");
    expect(suggestedHtml).not.toContain("ring-red-500");

    const hiddenHtml = renderToStaticMarkup(
      <LiveControls
        {...baseProps}
        timerMode="none"
        elapsedTime={undefined}
        stageSecondsLeft={90}
      />,
    );
    expect(hiddenHtml).not.toContain("suggested-stage-timer");
    expect(hiddenHtml).not.toContain("01:30");
    expect(hiddenHtml).not.toContain("<svg viewBox=\"0 0 56 56\"");
  });

  it("formats continuous wall-clock elapsed time, sums total case duration, and classifies pacing milestones", () => {
    expect(formatElapsedClock(0)).toBe("00:00");
    expect(formatElapsedClock(754)).toBe("12:34");
    expect(formatElapsedClock(3665)).toBe("1:01:05");

    const timings = extractSuggestedDurationsByTitle(scheduleDoc);
    const stages = timings.map((t) => ({
      title: t.title,
      settings: { suggested_duration_minutes: t.minutes },
    }));
    expect(resolveTotalCaseDurationSeconds(stages)).toBe(2700);
    expect(resolveTotalCaseDurationSeconds([{ title: "Unscheduled", settings: {} }])).toBeNull();

    expect(getStagePacingMilestone(180, 360)).toBe("ok");
    expect(getStagePacingMilestone(60, 360)).toBe("approaching");
    expect(getStagePacingMilestone(45, 90)).toBe("ok"); // short stage < 120s skips approaching alert
    expect(getStagePacingMilestone(0, 360)).toBe("elapsed");
    expect(getStagePacingMilestone(-25, 360)).toBe("elapsed");

    const note = formatPacingStatusForPrompt({
      stageTitle: "History and examination",
      nextStageTitle: "Initial investigations and haematology",
      stageSecondsLeft: 45,
      stageDurationSeconds: 360,
      sessionElapsedSeconds: 315,
      totalCaseSeconds: 2700,
    });
    expect(note).toContain("[PACING STATUS");
    expect(note).toContain("00:45 remaining");
    expect(note).toContain("05:15 / 45:00 planned total");
    expect(note).toContain("Initial investigations and haematology");
  });

  it("keeps both overall session wall-clock timer and suggested stage timer visible while paused", () => {
    const html = renderToStaticMarkup(
      <LiveControls
        status="connected"
        isPaused={true}
        isRecording={false}
        isSpeaking={false}
        isTextMode={false}
        textInput=""
        canAdvance={true}
        isMuted={false}
        showAdvanceHint={false}
        timerMode="suggested"
        timerLabel="Suggested time remaining for this stage"
        elapsedTime="00:45"
        stageSecondsLeft={45}
        isTimeApproaching={true}
        stageTimeReachedHint={true}
        sessionElapsedText="12:34"
        sessionTotalText="45:00"
        personas={[
          { roleKey: "veterinarian", label: "VET", fallbackText: "VET", isActive: true },
          { roleKey: "veterinary-nurse", label: "NURSE", fallbackText: "NUR", isActive: false },
        ]}
        onToggleMic={vi.fn()}
        onSelectPersona={vi.fn()}
        onTextInputChange={vi.fn()}
        onSendText={vi.fn()}
        onAdvanceStage={vi.fn()}
        onEndSession={vi.fn()}
        onToggleMute={vi.fn()}
        onTogglePause={vi.fn()}
      />,
    );
    expect(html).toContain("data-testid=\"session-wall-timer\"");
    expect(html).toContain("12:34");
    expect(html).toContain("/ 45:00");
    expect(html).toContain("data-testid=\"suggested-stage-timer\"");
    expect(html).toContain("00:45");
    expect(html).toContain("border-amber-400");
  });

  it("computes clamped stage elapsed ratio and renders per-stage duration badges + live fill bar in ProgressSidebar without spoiling upcoming stage titles", () => {
    expect(computeStageElapsedRatio(360, 360)).toBe(0);
    expect(computeStageElapsedRatio(180, 360)).toBe(0.5);
    expect(computeStageElapsedRatio(0, 360)).toBe(1);
    expect(computeStageElapsedRatio(-45, 360)).toBe(1);
    expect(formatStageDurationBadge(6)).toBe("6 min");
    expect(formatStageDurationBadge(4.5)).toBe("4.5 min");

    const mockCase = {
      id: "case-horse",
      title: "Chronic Coughing Horse",
      species: "Equine",
      category: "Internal Medicine",
    } as unknown as Case;

    const stages: Stage[] = [
      {
        id: "s1",
        title: "History and examination",
        completed: true,
        role: "Veterinarian",
        settings: { suggested_duration_minutes: 6, timer_mode: "suggested" },
      } as unknown as Stage,
      {
        id: "s2",
        title: "Initial investigations and haematology",
        completed: false,
        role: "Veterinarian",
        settings: { suggested_duration_minutes: 7, timer_mode: "suggested" },
      } as unknown as Stage,
      {
        id: "s3",
        title: "Bronchoalveolar lavage (BAL)",
        completed: false,
        role: "Veterinarian",
        settings: { suggested_duration_minutes: 4, timer_mode: "suggested" },
      } as unknown as Stage,
    ];

    const midHtml = renderToStaticMarkup(
      <ProgressSidebar
        caseItem={mockCase}
        stages={stages}
        currentStageIndex={1}
        onStageSelect={vi.fn()}
        stageSecondsLeft={210}
        stageDurationSeconds={420}
        stageTimerMode="suggested"
        sessionElapsedText="09:30"
        sessionTotalText="17:00"
      />,
    );
    expect(midHtml).toContain("History and examination");
    expect(midHtml).toContain("Initial investigations and haematology");
    expect(midHtml).toContain("Upcoming Stage");
    expect(midHtml).not.toContain("Bronchoalveolar lavage (BAL)");
    expect(midHtml).toContain("6 min");
    expect(midHtml).toContain("7 min");
    expect(midHtml).toContain("4 min");
    expect(midHtml).toContain('data-testid="active-stage-fill-backdrop"');
    expect(midHtml).toContain("width:50%");
    expect(midHtml).toContain("border-r-2");
    expect(midHtml).toContain('data-testid="active-stage-time-fill"');
    expect(midHtml).toContain('value="0.5"');
    expect(midHtml).toContain("03:30 remaining");
    expect(midHtml).toContain('data-testid="sidebar-session-timer"');
    expect(midHtml).toContain("09:30");
    expect(midHtml).toContain("/ 17:00");

    const overtimeHtml = renderToStaticMarkup(
      <ProgressSidebar
        caseItem={mockCase}
        stages={stages}
        currentStageIndex={1}
        onStageSelect={vi.fn()}
        stageSecondsLeft={-30}
        stageDurationSeconds={420}
        stageTimerMode="suggested"
      />,
    );
    expect(overtimeHtml).toContain('value="1"');
    expect(overtimeHtml).toContain("+00:30 over suggested time");
    expect(overtimeHtml).toContain("border-amber-500/60");

    // Inferred stageDurationsSeconds prop renders badges even when stage.settings is empty
    const legacyStages: Stage[] = [
      { id: "l1", title: "Stage 1: Examination and Problem List", completed: false, role: "Veterinarian", settings: {} } as unknown as Stage,
      { id: "l2", title: "Stage 2: Investigations", completed: false, role: "Veterinarian", settings: {} } as unknown as Stage,
    ];
    const inferredHtml = renderToStaticMarkup(
      <ProgressSidebar
        caseItem={mockCase}
        stages={legacyStages}
        currentStageIndex={0}
        onStageSelect={vi.fn()}
        stageSecondsLeft={300}
        stageDurationSeconds={360}
        stageTimerMode="suggested"
        stageDurationsSeconds={[360, 420]}
      />,
    );
    expect(inferredHtml).toContain("Stage 1: Examination and Problem List");
    expect(inferredHtml).toContain("6 min");
    expect(inferredHtml).toContain("7 min");
    expect(inferredHtml).toContain('data-testid="active-stage-fill-backdrop"');
  });

  it("parses markdown pipe tables & DOCX adjacent-line timings and resolves renamed legacy stage headings while honoring timer_mode='none'", () => {
    const pipeTableDoc = `
| Stage | Activity | Duration |
| --- | --- | --- |
| 1 | History and examination | 6 min |
| 2 | Initial investigations and haematology | 7 min |
| 3 | Faecal worm egg count | 6 min |
| 4 | Parasite life cycles and Baermann test | 5 min |
| 5 | Tracheal wash | 5 min |
| 6 | Bronchoalveolar lavage (BAL) | 4 min |
| 7 | Host–parasite immunology | 8 min |
| 8 | Case summary and follow-up | 4 min |
| | Total | 45 min |
`;
    const fromTable = extractSuggestedDurationsByTitle(pipeTableDoc);
    expect(fromTable.map((t) => t.minutes)).toEqual([6, 7, 6, 5, 5, 4, 8, 4]);

    const docxAdjacentLines = `
History and examination
6 min
Initial investigations and haematology
7 min
Total
13 min
`;
    expect(extractSuggestedDurationsByTitle(docxAdjacentLines).map((t) => t.minutes)).toEqual([6, 7]);

    // Ignores clinical symptom durations, catches explicitly labeled stage duration
    expect(
      parseLabeledStageDurationMinutesFromBody("Horse has been coughing for 10 minutes after exercise."),
    ).toBeNull();
    expect(
      parseLabeledStageDurationMinutesFromBody("Suggested duration: 6 min. Perform thoracic exam."),
    ).toBe(6);

    const legacyHorseStages = [
      { title: "Stage 1: Examination and Problem List", settings: {} },
      { title: "Stage 2: Baseline bloodwork & haematology", settings: {} },
      { title: "Stage 3: FWEC & parasitology", settings: {} },
      { title: "Stage 4: Baermann & life cycles", settings: {} },
      { title: "Stage 5: Tracheal wash", settings: { suggested_duration_minutes: 9 } }, // explicit wins!
      { title: "Stage 6: BAL interpretation", settings: { timer_mode: "none" } }, // opt-out honored!
      { title: "Stage 7: Immunology", settings: {} },
      { title: "Stage 8: Summary and follow-up", settings: {} },
    ];
    const resolved = resolveCaseStageDurationsSeconds(legacyHorseStages, scheduleDoc);
    expect(resolved).toEqual([360, 420, 360, 300, 540, null, 480, 240]);
  });
});
