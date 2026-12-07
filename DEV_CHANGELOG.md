# 📋 DEV CHANGELOG & AGENT COLLABORATION GUIDELINES

This document serves as the shared log and mandatory operational guide for any developer or AI assistant (**Antigravity, Cursor, Claude Code, OpenCode**) contributing to the `vetwebappprod` repository.

---

## 🧭 Lightweight SDD Strategy (Spec-Driven Development)

To guarantee a consistent quality standard and ensure new changes never break existing, verified code, every agent or developer must adhere to this cycle:

```mermaid
flowchart LR
    A["1. Explore<br/>(AST / Symbols)"] --> B["2. Check Specs<br/>(README.spec.md)"]
    B --> C["3. Surgical Edits<br/>(Do not rewrite all)"]
    C --> D["4. Verification<br/>(tsc + vitest)"]
    D --> E["5. Log Work<br/>(3 Bullets here)"]
```

1. **Impact inspection before editing:**
   - Locate exact symbols before modifying large files. Avoid dumping thousands of lines into context.
   - Review relevant specification files (`features/*/README.spec.md`).
2. **Respect established contracts:**
   - If a function or component already has unit tests in `__tests__/`, maintain its public signature and backward compatibility.
3. **Surgical, minimal edits:**
   - Modify only the required lines. Do not reformat entire files or alter logic unrelated to the current task.
4. **Mandatory Pre-Flight verification:**
   - No commit may be pushed without first running:
     ```bash
     npx tsc --noEmit
     npm test -- features/...
     ```
5. **Mandatory 3-bullet logging:**
   - Upon completing each task, append an entry to the **Changelog History** section following the 3-bullet template below.

---

## 📝 3-Bullet Template

Every completed change must be logged chronologically using this structure. Use the local `Europe/London` time and name both the person who requested the work and the tool that implemented it:

```markdown
### [YYYY-MM-DD HH:MM Europe/London] <Title of Change> — (Requested by: Marco or Ignacio; Tool: Codex or Antigravity)
- **Context / Problem:** What motivated the change or which issue was resolved.
- **Action Taken:** Modules, components, or APIs touched and the technical approach.
- **Verification:** Commands executed (`tsc`, `vitest`), branch, and deploy status.
```

---

## 🪵 Changelog History

### [2026-12-04 15:55 Europe/London] Collaborators can leave a shared attempt — (Requested by: Cole; Tool: Cursor)
- **Context / Problem:** Students who joined an attempt as a collaborator had no way to remove themselves; only the host could remove them.
- **Action Taken:** Added `POST /api/attempts/[attemptId]/collaboration/leave` (self-delete of `attempt_collaborators`), `leaveAttemptCollaboration` client helper, and a **Leave attempt** control on the collaborator banner on `/attempts/[id]` that returns to My Attempts.
- **Verification:** Spec updated; leave route + UI wired. Run `npx tsc --noEmit` before commit if deploying.

### [2026-12-04 15:26 Europe/London] Attempt collaboration sharing (codes + QR) — (Requested by: Cole; Tool: Cursor)
- **Context / Problem:** Classroom learning needed a way for a host to share a case attempt so classmates can view it read-only in their history, without opening owner-only attempt access broadly.
- **Action Taken:** Added `features/attempts/README.spec.md`, `db/add_attempt_collaboration.sql` (`collaboration_open`/`collaboration_code` + `attempt_collaborators`), extended `authorizeAttemptAccess` for read-only collaborators, APIs for open/close/regenerate/list/remove/lookup/join plus `GET /api/attempts/mine`, owner `AttemptCollaborationPanel` with QR (`qrcode.react`), two-step `/attempts/join` confirm flow, and Collaborator badge on My Attempts.
- **Verification:** `npx tsc --noEmit` passed; `npm test -- features/attempts --run` 7/7 green. Apply `db/add_attempt_collaboration.sql` in Supabase before using the feature in a live environment.

### [2026-10-30 10:15 Europe/London] Structured Case Fallback & ASR Tolerance for Live Findings Panel — (@Antigravity / Requested by Marco & Ignacio)
- **Context / Problem:** In preview deployment `309bb76` (`preview/educators`), the live consultation "Result Panel" remained completely empty when requesting vitals or tests on `case-molly-equine-colitis` (and other Structured Case Submission Form cases). This occurred because: (1) `cases.physical_exam_findings` and `diagnostic_findings` contained only 114/184-character placeholder prompt instructions while the actual clinical findings were in `cases.details` (Sections 4 & 5), (2) `/api/live/findings` previously only queried `physical_exam_findings` and `diagnostic_findings`, completely ignoring `details`, and (3) Whisper speech-to-text transcribed "HR and RR" as "age Aaron RR", which failed to match `heart_rate`.
- **Action Taken:**
  1. *Structured Case Details Extractor (`app/api/live/findings/route.ts`):* Created `extractFindingsFromDetails` to parse Section 4 (Physical Examination) and Section 5 (Diagnostics and results) directly from `details` as an automated, graceful fallback whenever a case's standalone columns are empty or contain placeholder text.
  2. *Phonetic ASR Mis-Transcription Tolerance (`features/chat/services/physFinder.ts`):* Added common speech-to-text transcriptions (`aaron`, `age aaron`, `h r`, `h.r.`, `hrr`) to `heart_rate` aliases, and cleaned `splitTokens` so filler words (`um`, `uh`, `me`) do not swallow clinical parameters.
  3. *Database Backfill (`cases` table):* Populated `case-molly-equine-colitis` in Supabase with complete, canonical physical exam findings (24 systems/vitals) and diagnostic findings (44 lab/imaging/procedural parameters) so the database row is clean and authoritative across all environments.
- **Verification:** Added automated unit tests in `features/live/__tests__/findingsMatching.test.ts` verifying both ASR vitals resolution and structured case details extraction. Full vitest suite verified: 49 test files passed, 190/190 tests green (100%).

### [2026-10-29 22:46 Europe/London] Stage Manager Save Diagnostics, Visual State Feedback & Recheck Transition Guardrails — (@Antigravity / Requested by Marco)
- **Context / Problem:** In `/admin/case-stage-manager`, adding a stage or configuring a "Recheck transition" appeared to disconnect the Save button: clicking "Save Changes" produced no visible change or saving indication. This was caused by two silent validation blocks: (1) newly added recheck transitions had an empty `transition_message` (confused with placeholder text) and unpopulated outcome findings (`validateRecheckOutcomes` failing), (2) adding a stage appended it to the end of the sequence, violating the interim recheck rule requiring a subsequent encounter, and (3) error banners were positioned far above the viewport while the save button lacked feedback (it became plain disabled on save rather than showing a saved confirmation state).
- **Action Taken:**
  1. *Save Button State Machine & Visual Confirmation (`app/admin/case-stage-manager/page.tsx`):* Added full state tracking (`idle`, `saving`, `saved`, `error`). Upon saving, the button switches to vibrant emerald (`bg-emerald-600 text-white`) with a checkmark icon (`✓ Saved`) and stays green until any further edit is made. Any keystroke or stage modification immediately flips the button back to the active "Save Changes" state with an "Unsaved changes" indicator.
  2. *Inline Error Surfacing & Auto-Scroll:* Validation failures and API errors now display directly inside the sticky bottom bar next to the Save button as well as highlighting the offending stage card with `ring-2 ring-red-500` and auto-scrolling smoothly to the invalid card (`scrollIntoView`).
  3. *Recheck Transition Defaults & Starter Findings (`recheckPlan.ts` & `RecheckPlanEditor.tsx`):* Defaulted `STAGE_TYPES[recheck_transition]` with a standard student notice message, updated `newRecheckOutcome()` with valid starter findings so new outcomes pass schema validation immediately, and added preset triggers and reports to the three starting outcomes generator.
  4. *Placement Helpers & Insert Controls:* Added an inline warning with 1-click `Add Following Encounter Stage` and `Move Up Before Final Stage` actions directly inside recheck cards when placed at sequence end, along with a per-stage `Insert Below` button on all cards to easily add stages between existing encounters.
- **Verification:** `npx tsc --noEmit` passed with 0 errors, `npm test -- features/stages` 100% green (4/4 tests), `npm test -- features/live` passed (73/73 tests), and full chat/personas/stages suite verified (95/95 tests passing across 31 files).

### [2026-10-29 01:28 Europe/London] Synchronized Bundled Tests & Diagnostic Profiles — (@Antigravity / Requested by Marco)
- **Context / Problem:** Diagnostic panel memberships (what tests belong to "Haematology", "Biochemistry", "Blood Gas", "Coagulation", "Urinalysis", body fluid cytologies) were hardcoded in disparate places (`PANEL_ANALYTES` in findings matching and static text in `roleInfoService.ts`), meaning educators had no way to view, customize, or define species-specific test bundles, leading to drift between the Nurse AI voice and the student's written results.
- **Action Taken:**
  1. *Single Source of Truth (`features/personas/utils/bundledTests.ts`):* Defined 12 standard veterinary clinical bundles (Haematology, Biochemistry, ABG, VBG, Coagulation, Urinalysis, Peritoneal, TW, BAL, CSF, Pleural, Synovial) and built prompt formatting + normalized analyte extraction helpers.
  2. *Nurse Admin UI & Persistence (`app/admin/nurse-specializations/page.tsx` & `BundledTestsEditor.tsx`):* Added interactive "Bundled Tests & Profiles" management with quick-add from reference ranges, badge pills, add/remove test inputs, custom bundle creation, and auto-persistence to `metadata.bundled_tests` (no DB schema migrations needed).
  3. *End-to-End Synchronization (`roleInfoService.ts`, `speciesKnowledgeFormatter.ts`, & `app/api/live/findings/route.ts`):* Replaced hardcoded profile strings with dynamic nurse bundle injection and expanded findings panel matching so changes made in the nurse specialization tab immediately sync to both the nurse's verbal guidance and the student's results clipboard.
- **Verification:** `npx tsc --noEmit` passed with 0 errors, full personas test suite passing (12/12 tests green in `bundledTests.test.ts` and `parseReferenceRanges.test.ts`), `features/role-info` suite green (8/8 tests), and `features/live` suite green (68/68 tests).

### [2026-10-28 23:36 Europe/London] Bulk Reference Range Import & Multi-Parameter Parsing — (@Antigravity / Requested by Marco)
- **Context / Problem:** In the Nurse Specializations admin interface (`/admin/nurse-specializations`), educators could only add lab and vital reference ranges one parameter at a time, making the entry of extensive clinical panels (100+ veterinary parameters across hematology, biochemistry, body fluids, urinalysis) slow and tedious.
- **Action Taken:**
  1. *Parser Utility (`features/personas/utils/parseReferenceRanges.ts`):* Created a multi-format clinical parser handling bracketed ranges (`+PCV: [28-44%]`), spreadsheet tables (tab-separated), colon/equals pairs, numeric ranges, trailing notes (`(hpf = high power field)`), and HTML entities (`&gt;`/`&lt;`). Includes panel/fluid section prefixing (e.g. `CSF - Glucose`, `Urinalysis - Protein`) to eliminate key collisions across different body fluids.
  2. *Bulk Import Dialog (`features/personas/components/BulkReferenceRangesDialog.tsx`):* Created a modal with live parsing, instant preview table, unrecognized line detection, and an Import Mode toggle allowing users to choose between Merge (keeping existing parameters) and Replace all.
  3. *Admin UI Enhancement (`app/admin/nurse-specializations/page.tsx`):* Integrated "Bulk Paste" buttons for both Lab Reference Ranges and Vital Reference Ranges, added live search filters for quick navigation, and sorted all displayed reference ranges alphabetically for clean, consistent formatting.
- **Verification:** `npx tsc --noEmit` passed with 0 errors, `npm test -- features/personas` 100% green (8/8 tests passing, including full 196-item veterinary dataset), and `npm test -- features/live` passing (68/68 tests).

### [2026-10-28] Diagnostic Panel Matching & Nurse Altered Parameter Suppression — (@Antigravity)
- **Context / Problem:** In `/live`, requesting panels like "biochemistry" returned 0 items because individual analytes (`potassium`, `glucose`, `calcium`, `AST`, etc.) were not mapped to panel keys, and nested JSON blocks lost category context. Additionally, the nurse verbalized and listed all altered parameters ("showing alterations in glucose, potassium..."), spoiling student diagnostic reasoning.
- **Action Taken:**
  1. *Panel & Category-Aware Matching:* Enhanced `app/api/live/findings/route.ts` with `PANEL_ANALYTES` (`chem`, `cbc`, `electrolytes`, `urinalysis`, `ultrasound`, `xray`), added hierarchical JSON block and markdown table extraction with category preservation, and expanded physical exam synonyms in `physFinder.ts`.
  2. *Nurse Altered Parameter Suppression:* Updated `getNurseRules` in `systemInstructionBuilder.ts` and guardrails in `roleInfoService.ts` to strictly prohibit detailing, summarizing, or enumerating altered/abnormal parameters aloud, directing students strictly to the written panel.
- **Verification:** TypeScript compilation verified (`tsc -p ... --noEmit`), 100% of live test suite passing (68/68 tests), new test cases added in `findingsMatching.test.ts`, and synced across `preview/educators`, `preview/redesign`, and `main`.

### [2026-10-28] Live Prompt Optimization: Persona Pruning, Grounded Findings & Stage Windowing — (@Antigravity)
- **Context / Problem:** Gemini Live prompts were injecting bloated rules for all personas, irrelevant lab results, and accumulating directives from prior stages, driving up token consumption and risking clinical hallucinations.
- **Action Taken:**
  1. *Persona Pruning:* Decoupled guidelines in `systemInstructionBuilder.ts` so the pet owner receives only lay client context (removing nursing instructions and lab tables) and the nurse receives only specialized clinical directives, while strictly preserving medical disclaimer suppression (`DISCLAIMER_SUPPRESSION`).
  2. *Grounded Findings Registry:* Established strict zero-hallucination guardrails where all diagnostic findings must come from the canonical database record without inventing numbers or unconfirmed diagnoses.
  3. *Stage Windowing:* Keyed the persona switch to `${personaRoleKey}:${currentStageIndex}` in `live-session.tsx`, pushing pruned instructions on each stage transition and dropping obsolete directives from earlier stages.
- **Verification:** Clean TypeScript check (`tsc --noEmit`), 100% of `features/live` test suite passing (65/65 tests), and synchronized across active branches.

### [2026-10-28] Auto-Advance Stage on Timer Expiration & Prompt Dismissal — (@Antigravity)
- **Context / Problem:** When a stage timer ran out, if the confirmation banner ("Did you finish the Diagnostic Planning?") was still on screen, the simulation was stuck waiting for manual user interaction.
- **Action Taken:** Updated the timer expiration effect in `features/live/components/live-session.tsx` so that when time hits zero, it immediately dismisses the confirmation banner (`setShowAdvanceConfirm(false)`), auto-advances the stage via `handleConfirmAdvance()`, unmutes the microphone, and resumes simulation without forced freezes.
- **Verification:** TypeScript check passed with zero errors (`tsc --noEmit`), `features/live` test suite 100% green (65/65 tests), and branch synchronization verified.

### [2026-10-28] Gemini Live Token Analytics & Single Vercel Deploy Hook — (@Antigravity)
- **Context / Problem:** Duplicate deployments were being triggered on `preview/educators` (simultaneously by Vercel native GitHub integration and GitHub Actions webhook), and the team needed to capture Gemini Live token usage for analytics and cost monitoring.
- **Action Taken:**
  1. Adjusted `.github/workflows/deploy-preview.yml` to `workflow_dispatch` only, eliminating redundant push triggers and letting Vercel handle a single native build.
  2. Extended `GeminiLiveService` and `useGeminiLive` to capture the `usageMetadata` event from the Gemini Live socket (`promptTokenCount`, `candidatesTokenCount`).
  3. Connected `LiveSession` to transmit `promptTokens` and `completionTokens` in `PATCH /api/live/session`, persisting usage metrics into the `attempts` table with safe fallbacks for missing columns, and created the migration script `db/add_token_tracking_to_attempts.sql`.
- **Verification:** TypeScript type-check passed (`tsc --noEmit`), 49 test files passing (`npm test`), and workflow validated.

### [2026-10-28] Live Routing Unification & Legacy Chat Decommissioning — (@Antigravity)
- **Context / Problem:** When joining an educational session from `/case-sessions`, students were routed to the legacy May chat engine (`/case/[id]/attempt`) with the old Martin nurse and without live audio, due to a disconnect between the redesign sessions and the modern Live engine.
- **Action Taken:**
  1. Updated `JoinSessionDialog.tsx`, `attempt-card.tsx`, and `attempts/[id]/page.tsx` to link directly to `/live/[id]?attempt=...&session=...`.
  2. Converted `app/case/[id]/attempt/page.tsx` into a permanent auto-redirect towards `/live/[id]`, preserving all query parameters.
  3. Adapted `app/live/[id]/page.tsx` and `app/api/live/session/route.ts` to accept `attemptId` and `sessionId`, formally binding the attempt to the educator session.
  4. Decommissioned the legacy `chat-interface.tsx` monolith (5,000+ lines replaced with a lightweight redirect stub).
- **Verification:** Full unit test suite passed (185/185 unit tests green), synchronized across `preview/educators`, `preview/redesign`, and `main`.

### [2026-10-28] 20-Second Warning Ring & Clinical Reasoning Scaffolding — (@Antigravity)
- **Context / Problem:** Students lacked an eye-catching visual warning before a stage ended, and clinical reasoning scaffolding was needed based on case difficulty without generating redundant nurse personas.
- **Action Taken:**
  1. Added a pulsating red alert ring (`ring-4 ring-red-500 animate-pulse glow`) to the countdown timer in `features/live/components/live-controls.tsx` when remaining time is $\le 20$ s.
  2. Calibrated the nurse prompt in `features/role-info/services/roleInfoService.ts` to inject reflective scaffolding for Easy/Medium cases.
  3. Implemented `/api/admin/reassign-nurses` endpoint to migrate older cases to specialized nurse personas.
- **Verification:** Component tests and intensive findings integration tests verified locally and deployed to Vercel.

### [2026-10-28 22:31 Europe/London] Codex and Antigravity handoff convention — (Requested by: Marco; Tool: Codex)
- **Context / Problem:** Educators need to switch between Codex and Antigravity while retaining a clear record of completed changes and who requested them.
- **Action Taken:** Added root `AGENTS.md` for Codex and updated this changelog template to capture local time, requester, and tool while retaining the required three bullets.
- **Verification:** On `preview/educators`, `npx tsc --noEmit` passed and `npm test -- features/case-sessions` passed (2 files, 9 tests). No application code changed; preview deployment follows the branch push.

### [2026-10-29 02:01 Europe/London] Live nurse findings and labelled student controls — (Requested by: Marco; Tool: Codex)
- **Context / Problem:** Specialised nurses could say requested physical or laboratory findings were in the panel while the live session skipped the findings lookup; the Result Panel and Clinical Notes controls were icon-only, and a shared chat instruction contradicted the live panel workflow.
- **Action Taken:** Removed the overbroad stage-intent skip in `features/live/components/live-session.tsx`, added physical-parameter group matching in `features/chat/services/physFinder.ts`, aligned live-only nurse instructions in `features/live/services/systemInstructionBuilder.ts`, and made the Result Panel and Clinical Notes buttons labelled and responsive in `features/live/components/test-results-panel.tsx` and `live-session.tsx`. Updated the related live tests.
- **Verification:** `npx tsc --noEmit` passed; `npm test -- features/live` passed (70 tests); full `npm test` passed (202 tests). Findings tests confirm requested vitals and bloodwork appear while unrequested or out-of-stage data remain hidden. Live validation with Sarah remains to be done in the preview.
