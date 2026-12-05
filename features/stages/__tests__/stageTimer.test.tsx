import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  extractSuggestedDurationsByTitle,
  formatElapsedClock,
  formatPacingStatusForPrompt,
  formatStageTimerDisplay,
  getStagePacingMilestone,
  matchSuggestedMinutesForStage,
  parseStageDurationMinutesFromText,
  resolveExplicitStageDurationSeconds,
  resolveTotalCaseDurationSeconds,
} from "@/features/stages/utils/stageTimer";
import { normalizeExtractedStages } from "@/features/stages/services/stageExtractor";
import { LiveControls } from "@/features/live/components/live-controls";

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
});
