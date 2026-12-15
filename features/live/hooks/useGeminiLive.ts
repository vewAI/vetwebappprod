"use client";

import { useRef, useState, useCallback, useEffect } from "react";
import { GeminiLiveService, getSilenceDurationForRole } from "../services/geminiLiveService";
import {
  getToolsSignature,
  type LiveToolFunctionCall,
  type LiveToolFunctionResponse,
} from "../services/liveFindingsTool";
import type { Message } from "@/features/chat/models/chat";
import type {
  LiveSessionStatus,
  PersonaInstruction,
  LiveTokenUsage,
} from "../types";
import {
  appendLiveTextFragment,
  filterLivePersonaText,
  mergeUserInputTranscription,
} from "../utils/filterLiveResponse";
import { normalizeSpokenNumbersToDigits } from "../utils/normalizeSpokenNumbers";
import { isLikelyNonEnglish, translateTranscriptToEnglish, UNRECOGNIZED_VOICE_PLACEHOLDER } from "../utils/transcriptLanguage";

export type UseGeminiLiveResult = {
  status: LiveSessionStatus;
  isSpeaking: boolean;
  messages: Message[];
  /** Live interim transcription of what the user is saying (not yet final). */
  pendingInput: string | null;
  currentPersona: PersonaInstruction | null;
  error: string | null;
  connect: (token: string, persona: PersonaInstruction) => Promise<void>;
  disconnect: () => void;
  sendAudio: (chunk: ArrayBuffer) => void;
  sendAudioStreamEnd: () => void;
  setMicInputEnabled: (enabled: boolean) => void;
  sendText: (text: string) => void;
  switchPersona: (persona: PersonaInstruction, conversationContext?: string) => void;
  sendContext: (context: string) => void;
  sendPacingUpdate: (note: string) => void;
  sendPanelStatusUpdate: (note: string) => void;
  sendToolResponse: (responses: LiveToolFunctionResponse[]) => void;
  interrupt: () => void;
  setOnAudio: (cb: ((chunk: ArrayBuffer) => void) | null) => void;
  setOnInterrupted: (cb: (() => void) | null) => void;
  setOnToolCall: (cb: ((calls: LiveToolFunctionCall[]) => void) | null) => void;
  setOnToolCallCancellation: (cb: ((ids: string[]) => void) | null) => void;
  /** True while the persona's generated audio is actually playing locally. */
  setModelAudioActive: (active: boolean) => void;
  setKnownPersonaNames: (names: string[]) => void;
  tokenUsage: LiveTokenUsage;
};

export function useGeminiLive(
  currentStageIndex: number = 0,
  initialMessages: Message[] = []
): UseGeminiLiveResult {
  const serviceRef = useRef<GeminiLiveService | null>(null);
  const entryIdCounterRef = useRef(0);
  const [status, setStatus] = useState<LiveSessionStatus>("idle");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [pendingInput, setPendingInput] = useState<string | null>(null);
  const [currentPersona, setCurrentPersona] = useState<PersonaInstruction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenUsage, setTokenUsage] = useState<LiveTokenUsage>({
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  const tokenUsageRef = useRef<LiveTokenUsage>({
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  const micInputEnabledRef = useRef(true);

  // Synchronous mirror of `messages` so event handlers (which run outside
  // React's render cycle) can build on the latest transcript.
  const messagesRef = useRef<Message[]>(initialMessages);

  // Latest interim input transcription not yet committed to `messages`.
  const pendingInputRef = useRef<string | null>(null);

  // Live user entry tracking: the user's words are committed to the log as
  // soon as the first transcription event arrives and updated in place, so
  // they always appear BEFORE the persona reply regardless of the order the
  // server delivers input/output transcription events.
  const pendingUserIdRef = useRef<string | null>(null);
  const pendingUserFinalRef = useRef(false);
  const lastFlushedUserIdRef = useRef<string | null>(null);
  const lastFlushedAtRef = useRef(0);

  // Partial assistant text of the current turn (see mergeAssistantFragment).
  const pendingAssistantRef = useRef<string | null>(null);

  const onAudioRef = useRef<((chunk: ArrayBuffer) => void) | null>(null);
  const onInterruptedRef = useRef<(() => void) | null>(null);
  const onToolCallRef = useRef<((calls: LiveToolFunctionCall[]) => void) | null>(null);
  const onToolCallCancellationRef = useRef<((ids: string[]) => void) | null>(null);
  // Echo guard mirror: true while the persona's audio is being generated OR
  // still playing through the local queue.
  const isSpeakingRef = useRef(false);
  const modelAudioActiveRef = useRef(false);
  // Timestamp when the current assistant audio turn started so late-arriving
  // side-channel `inputTranscription` chunks from the student's just-finished
  // turn (typically 100–900 ms after first audio packet) are not dropped.
  const speakingStartedAtRef = useRef(0);
  // Display names of every session persona — used to strip speaker-label
  // artifacts copied from the replayed transcript format.
  const knownPersonaNamesRef = useRef<string[]>([]);

  const LATE_INPUT_TRANSCRIPTION_GRACE_MS = 2000;
  const LATE_USER_MERGE_WINDOW_MS = 2500;

  const setSpeaking = useCallback((v: boolean) => {
    if (v && !isSpeakingRef.current) {
      speakingStartedAtRef.current = Date.now();
    } else if (!v && !modelAudioActiveRef.current) {
      speakingStartedAtRef.current = 0;
    }
    isSpeakingRef.current = v;
    setIsSpeaking(v);
  }, []);

  const setModelAudioActive = useCallback((active: boolean) => {
    if (active && !modelAudioActiveRef.current && speakingStartedAtRef.current === 0) {
      speakingStartedAtRef.current = Date.now();
    } else if (!active && !isSpeakingRef.current) {
      speakingStartedAtRef.current = 0;
    }
    modelAudioActiveRef.current = active;
  }, []);

  const setKnownPersonaNames = useCallback((names: string[]) => {
    knownPersonaNamesRef.current = names.filter(Boolean);
  }, []);

  const personaRef = useRef<PersonaInstruction | null>(null);
  const tokenRef = useRef<string | null>(null);
  const stageIndexRef = useRef(currentStageIndex);
  stageIndexRef.current = currentStageIndex;

  const commitMessages = useCallback((next: Message[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const appendUserMessage = useCallback(
    (text: string, dedupeLast = false) => {
      // Dedupe only on demand (flush path): guards against a finished event
      // adding the same utterance right before the turnComplete flush.
      if (dedupeLast) {
        const prev = messagesRef.current;
        const last = prev[prev.length - 1];
        if (last && last.role === "user" && last.content === text) return;
      }
      commitMessages([
        ...messagesRef.current,
        {
          id: `entry_${++entryIdCounterRef.current}`,
          role: "user" as const,
          content: text,
          timestamp: new Date().toISOString(),
          stageIndex: stageIndexRef.current,
          displayRole: "You",
          personaRoleKey: personaRef.current?.roleKey,
          status: "sent" as const,
        },
      ]);
    },
    [commitMessages]
  );

  const resetPendingAssistant = useCallback(() => {
    pendingAssistantRef.current = null;

  }, []);

  // The model's own TTS picked up by an open mic gets transcribed as user
  // input. If a candidate "user" utterance matches the currently streaming or
  // latest assistant message, it is echo — drop it.
  const isEchoOfAssistant = useCallback(
    (text: string): boolean => {
      const norm = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
      const candidate = norm(text);
      if (candidate.length < 4) return false;
      const lastAssistant = [...messagesRef.current]
        .reverse()
        .find((m) => m.role !== "user");
      const sources = [pendingAssistantRef.current ?? "", lastAssistant?.content ?? ""]
        .map(norm)
        .filter(Boolean);
      if (sources.length === 0) return false;
      return sources.some((assistant) => {
        if (assistant === candidate) return true;
        if (candidate.length >= 12 && (isSpeakingRef.current || modelAudioActiveRef.current)) {
          if (assistant.includes(candidate)) return true;
        }
        if (candidate.length >= 25) {
          return assistant.includes(candidate) || candidate.includes(assistant);
        }
        return false;
      });
    },
    []
  );

  // Create or update the in-flight user entry (see pendingUserIdRef), merging
  // incremental delta chunks as well as cumulative prefixes so earlier items
  // in a spoken list (e.g. "TPR, mucous membranes, CRT, lymph nodes") are never
  // overwritten by a trailing chunk.
  const upsertPendingUserEntry = useCallback(
    (rawFragment: string, finished = false): string => {
      const trimmed = rawFragment.trim();
      const prev = messagesRef.current;
      const id = pendingUserIdRef.current;

      if (id) {
        const existing = prev.find((m) => m.id === id);
        if (!existing) return trimmed;
        const merged = mergeUserInputTranscription(existing.content, rawFragment, finished);
        if (merged && merged !== existing.content) {
          commitMessages(prev.map((m) => (m.id === id ? { ...m, content: merged } : m)));
        }
        return merged || existing.content;
      }

      // No tracked entry: merge late-arriving tail chunks or `finished` revisions
      // into the just-flushed user bubble (even if a brief assistant reply such as
      // "Added." was already appended immediately after it at turnComplete).
      const flushedId = lastFlushedUserIdRef.current;
      if (flushedId && Date.now() - lastFlushedAtRef.current <= LATE_USER_MERGE_WINDOW_MS) {
        const flushedIdx = prev.findIndex((m) => m.id === flushedId && m.role === "user");
        const isLastEntry = flushedIdx !== -1 && flushedIdx === prev.length - 1;
        const isJustBeforeAssistant =
          flushedIdx !== -1 &&
          flushedIdx === prev.length - 2 &&
          prev[prev.length - 1]?.role !== "user";
        if (isLastEntry || isJustBeforeAssistant) {
          const existing = prev[flushedIdx];
          const looksLikeContinuation =
            finished ||
            isLastEntry ||
            isSpeakingRef.current ||
            modelAudioActiveRef.current ||
            trimmed.toLowerCase().startsWith(existing.content.toLowerCase()) ||
            /^[,;:.!?]|^(?:and|or|also|plus|with|then)\b|^[a-z]/.test(trimmed);
          if (looksLikeContinuation) {
            const merged = mergeUserInputTranscription(existing.content, rawFragment, finished);
            if (merged && merged !== existing.content) {
              commitMessages(
                prev.map((m) => (m.id === existing.id ? { ...m, content: merged } : m)),
              );
            }
            if (!finished) {
              pendingUserIdRef.current = existing.id;
            }
            return merged || existing.content;
          }
        }
      }

      const newId = `entry_${++entryIdCounterRef.current}`;
      pendingUserIdRef.current = newId;
      lastFlushedUserIdRef.current = null;
      commitMessages([
        ...prev,
        {
          id: newId,
          role: "user" as const,
          content: trimmed,
          timestamp: new Date().toISOString(),
          stageIndex: stageIndexRef.current,
          displayRole: "You",
          personaRoleKey: personaRef.current?.roleKey,
          status: "sent" as const,
        },
      ]);
      return trimmed;
    },
    [commitMessages]
  );

  // Speak-as-you-type commit: when the persona starts answering, commit the
  // words the student already dictated instead of waiting for the whole bubble
  // to finish. Gemini Live often reports the final `finished: true` revision
  // only AFTER turnComplete, and the late-merge window then expires (students
  // read a truncated question for many seconds). Results lookups read the
  // transcript, so a truncated bubble could also hide a requested parameter.
  const commitSpeechSoFar = useCallback(() => {
    const pending = pendingInputRef.current;
    const id = pendingUserIdRef.current;
    if (!pending || !id) return;
    pendingInputRef.current = null;
    setPendingInput(null);
    pendingUserFinalRef.current = true;
    lastFlushedUserIdRef.current = id;
    lastFlushedAtRef.current = Date.now();
  }, []);

  // Repair transcriptions delivered in the wrong language: replace the entry
  // content once the server-side translation resolves. The model heard the
  // original audio, so this only touches what the student reads.
  const rewriteEntryContent = useCallback(
    (entryId: string, expected: string, next: string) => {
      const current = messagesRef.current.find((m) => m.id === entryId);
      if (!current || current.content !== expected) return; // superseded
      commitMessages(
        messagesRef.current.map((m) => (m.id === entryId ? { ...m, content: next } : m))
      );
    },
    [commitMessages]
  );

  // Initialize service once
  useEffect(() => {
    serviceRef.current = new GeminiLiveService({
      onEvent: (event) => {
        switch (event.type) {
          case "connected":
            setStatus("connected");
            setError(null);
            break;
          case "usageMetadata": {
            const usage = event.data as Partial<LiveTokenUsage> | undefined;
            if (usage) {
              const updated: LiveTokenUsage = {
                promptTokens: Math.max(tokenUsageRef.current.promptTokens, usage.promptTokens ?? 0),
                completionTokens: Math.max(tokenUsageRef.current.completionTokens, usage.completionTokens ?? 0),
                totalTokens: Math.max(tokenUsageRef.current.totalTokens, usage.totalTokens ?? 0),
              };
              tokenUsageRef.current = updated;
              setTokenUsage(updated);
            }
            break;
          }
          case "audioReceived":
            if (event.data instanceof ArrayBuffer) {
              // Stream audio to the player immediately for a live, low-latency
              // conversation feel. Disclaimer blocking is handled by the
              // persona system prompt instead of gating playback here.
              onAudioRef.current?.(event.data);
              setSpeaking(true);
            }
            break;
          case "textReceived": {
            if (typeof event.data !== "string" || !personaRef.current) break;
            // Ordering guarantee: if the user's transcription hasn't been
            // committed yet, flush it FIRST so the reply never lands above
            // the question.
            if (pendingInputRef.current) {
              const flushed = pendingInputRef.current;
              pendingInputRef.current = null;
              setPendingInput(null);
              upsertPendingUserEntry(flushed, false);
              lastFlushedAtRef.current = Date.now();
            }
            // Do not leave the student's bubble on interim text for the whole
            // reply: commit what was said so far so the question is readable now.
            commitSpeechSoFar();
            // UX: the reply text is accumulated DURING the turn but committed
            // to the transcript only at turnComplete — the student focuses on
            // the voice instead of reading along.
            pendingAssistantRef.current = appendLiveTextFragment(
              pendingAssistantRef.current ?? "",
              event.data
            );
            break;
          }
          case "inputTranscription": {
            // STRICT MIC-OFF GUARD: drop voice transcriptions completely while
            // the user has switched the microphone off (typed messages go through
            // sendText directly, never inputTranscription).
            if (!micInputEnabledRef.current) {
              pendingInputRef.current = null;
              setPendingInput(null);
              break;
            }
            const payload = event.data;
            const text =
              typeof payload === "string"
                ? payload
                : (payload as { text?: string } | null)?.text ?? "";
            const finished =
              typeof payload === "object" &&
              payload !== null &&
              (payload as { finished?: boolean }).finished === true;
            if (!text || !text.trim()) break;

            // ECHO GUARD WITH LATE-TRANSCRIPTION GRACE WINDOW: Gemini Live's
            // side-channel `inputTranscription` tail/final packets frequently
            // arrive 100–900 ms AFTER the persona's first audio packet (e.g.
            // when the nurse says "Added."). Accept those packets during the
            // brief grace window or when finalizing an in-flight user turn,
            // while still blocking TTS echo via `isEchoOfAssistant`.
            if (isSpeakingRef.current || modelAudioActiveRef.current) {
              const withinGraceWindow =
                speakingStartedAtRef.current > 0 &&
                Date.now() - speakingStartedAtRef.current <= LATE_INPUT_TRANSCRIPTION_GRACE_MS;
              const finalizingActiveUtterance =
                finished &&
                (pendingUserIdRef.current !== null ||
                  (lastFlushedUserIdRef.current !== null &&
                    Date.now() - lastFlushedAtRef.current <= LATE_USER_MERGE_WINDOW_MS));
              if (!withinGraceWindow && !finalizingActiveUtterance) {
                if (pendingInputRef.current) {
                  const flushed = pendingInputRef.current;
                  pendingInputRef.current = null;
                  setPendingInput(null);
                  upsertPendingUserEntry(flushed, false);
                  lastFlushedAtRef.current = Date.now();
                } else {
                  setPendingInput(null);
                }
                break;
              }
            }

            // Late-arriving echo: a transcription that matches the streaming or
            // latest assistant reply is the model hearing itself — drop only the
            // echo packet without erasing already-committed user speech.
            if (isEchoOfAssistant(text)) {
              pendingInputRef.current = null;
              setPendingInput(null);
              break;
            }
            if (finished) {
              // Final transcription → merge/update the user entry with the
              // authoritative text so earlier delta chunks are preserved.
              pendingInputRef.current = null;
              setPendingInput(null);
              const targetIdBefore = pendingUserIdRef.current ?? lastFlushedUserIdRef.current;
              const mergedFinal = upsertPendingUserEntry(text, true);
              const committedId = pendingUserIdRef.current ?? targetIdBefore;
              pendingUserIdRef.current = null;
              pendingUserFinalRef.current = true;
              if (committedId) {
                lastFlushedUserIdRef.current = committedId;
                lastFlushedAtRef.current = Date.now();
              }
              if (committedId && mergedFinal && isLikelyNonEnglish(mergedFinal)) {
                const entryId = committedId;
                void translateTranscriptToEnglish(mergedFinal).then((english) => {
                  if (english && !isLikelyNonEnglish(english) && english !== mergedFinal) {
                    rewriteEntryContent(entryId, mergedFinal, english);
                  } else {
                    // Repair failed (or came back in another script) — show a
                    // neutral marker instead of confusing foreign script.
                    rewriteEntryContent(entryId, mergedFinal, UNRECOGNIZED_VOICE_PLACEHOLDER);
                  }
                });
              }
            } else {
              // Interim → accumulate incrementally in place until the final
              // event lands (preserves multi-item spoken lists).
              const merged = upsertPendingUserEntry(text, false);
              pendingInputRef.current = merged;
              setPendingInput(merged);
              pendingUserFinalRef.current = false;
            }
            break;
          }
          case "turnComplete": {
            // Defensive flush: if the final event never carried `finished: true`,
            // commit the accumulated interim text so the user's words still land
            // in the chat log and run the same non-English repair guard.
            if (pendingInputRef.current) {
              const flushed = pendingInputRef.current;
              pendingInputRef.current = null;
              setPendingInput(null);
              const mergedFlushed = upsertPendingUserEntry(flushed, false);
              const flushedId = pendingUserIdRef.current;
              if (flushedId && mergedFlushed && isLikelyNonEnglish(mergedFlushed)) {
                void translateTranscriptToEnglish(mergedFlushed).then((english) => {
                  if (english && !isLikelyNonEnglish(english) && english !== mergedFlushed) {
                    rewriteEntryContent(flushedId, mergedFlushed, english);
                  } else {
                    rewriteEntryContent(flushedId, mergedFlushed, UNRECOGNIZED_VOICE_PLACEHOLDER);
                  }
                });
              }
            }
            // Track the flushed entry so a late `finished` or tail chunk extends
            // it instead of duplicating it, then reset per-utterance state.
            if (pendingUserIdRef.current) {
              lastFlushedUserIdRef.current = pendingUserIdRef.current;
              lastFlushedAtRef.current = Date.now();
            }
            pendingUserIdRef.current = null;
            pendingUserFinalRef.current = false;

            // UX: NOW the reply becomes visible — the persona finished speaking.
            // Filter disclaimers and speaker-label artifacts, then commit the
            // accumulated text as ONE entry.
            if (personaRef.current && pendingAssistantRef.current) {
              let spoken = pendingAssistantRef.current;
              // Context-replay artifact: strip a leading known persona name.
              const knownNames = knownPersonaNamesRef.current
                .slice()
                .sort((a, b) => b.length - a.length);
              for (const name of knownNames) {
                const re = new RegExp(
                  `^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*`,
                  "i"
                );
                if (re.test(spoken)) {
                  spoken = spoken.replace(re, "");
                  break;
                }
              }
              const filtered = filterLivePersonaText(spoken);
              const formattedText = normalizeSpokenNumbersToDigits(filtered.text);
              if (!filtered.suppressed && formattedText.trim()) {
                const p = personaRef.current;
                commitMessages([
                  ...messagesRef.current,
                  {
                    id: `entry_${++entryIdCounterRef.current}`,
                    role: "assistant" as const,
                    content: formattedText,
                    timestamp: new Date().toISOString(),
                    stageIndex: stageIndexRef.current,
                    displayRole: p.displayName,
                    personaRoleKey: p.roleKey,
                    portraitUrl: p.portraitUrl,
                    status: "sent" as const,
                  },
                ]);
              }
              // Suppressed replies leave no transcript entry at all.
            }

            // Generation is complete; queued audio may still be draining.
            setSpeaking(false);
            resetPendingAssistant();
            break;
          }
          case "interrupted":
            pendingInputRef.current = null;
            setSpeaking(false);
            // Barge-in: the model was cut off mid-turn, so drop any audio the
            // local player still has queued (wired from live-session).
            onInterruptedRef.current?.();
            // Preserve the partial text spoken up to the point of interruption.
            if (personaRef.current && pendingAssistantRef.current) {
              const filtered = filterLivePersonaText(pendingAssistantRef.current);
              const formattedText = normalizeSpokenNumbersToDigits(filtered.text);
              if (!filtered.suppressed && formattedText.trim()) {
                const p = personaRef.current;
                commitMessages([
                  ...messagesRef.current,
                  {
                    id: `entry_${++entryIdCounterRef.current}`,
                    role: "assistant" as const,
                    content: `${formattedText}…`,
                    timestamp: new Date().toISOString(),
                    stageIndex: stageIndexRef.current,
                    displayRole: p.displayName,
                    personaRoleKey: p.roleKey,
                    portraitUrl: p.portraitUrl,
                    status: "sent" as const,
                  },
                ]);
              }
            }
            resetPendingAssistant();
            break;
          case "toolCall": {
            // Commit any interim user speech before executing tool calls so the
            // student's utterance sits cleanly above the persona's confirmation.
            commitSpeechSoFar();
            const payload = event.data as { functionCalls?: LiveToolFunctionCall[] } | null;
            if (Array.isArray(payload?.functionCalls) && payload.functionCalls.length > 0) {
              onToolCallRef.current?.(payload.functionCalls);
            }
            break;
          }
          case "toolCallCancellation": {
            const payload = event.data as { ids?: string[] } | null;
            if (Array.isArray(payload?.ids) && payload.ids.length > 0) {
              onToolCallCancellationRef.current?.(payload.ids);
            }
            break;
          }
          case "disconnected":
            setStatus("disconnected");
            setSpeaking(false);
            speakingStartedAtRef.current = 0;
            pendingInputRef.current = null;
            setPendingInput(null);
            pendingUserIdRef.current = null;
            pendingUserFinalRef.current = false;
            lastFlushedUserIdRef.current = null;
            lastFlushedAtRef.current = 0;
            resetPendingAssistant();
            // Show disconnect reason as error if it indicates a real problem
            const disconnectReason = typeof event.data === "string" ? event.data : null;
            if (disconnectReason && !disconnectReason.includes("Session ended")) {
              setError(disconnectReason);
            }
            break;
          case "error":
            setError(typeof event.data === "string" ? event.data : "Unknown error");
            setStatus("error");
            setSpeaking(false);
            speakingStartedAtRef.current = 0;
            pendingInputRef.current = null;
            setPendingInput(null);
            pendingUserIdRef.current = null;
            pendingUserFinalRef.current = false;
            lastFlushedUserIdRef.current = null;
            lastFlushedAtRef.current = 0;
            resetPendingAssistant();
            break;
        }
      },
    });

    return () => {
      serviceRef.current?.disconnect();
    };
  }, [appendUserMessage, commitMessages, resetPendingAssistant, upsertPendingUserEntry, rewriteEntryContent]);

  const connect = useCallback(
    async (token: string, persona: PersonaInstruction) => {
      if (!serviceRef.current) return;
      setStatus("connecting");
      setCurrentPersona(persona);
      personaRef.current = persona;
      tokenRef.current = token;
      setError(null);
      resetPendingAssistant();

      try {
        await serviceRef.current.connect(token, persona.systemInstruction, persona.voiceName, {
          silenceDurationMs: getSilenceDurationForRole(persona.roleKey),
          tools: persona.tools,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Connection failed");
        setStatus("error");
      }
    },
    [resetPendingAssistant]
  );

  const disconnect = useCallback(() => {
    serviceRef.current?.disconnect();
    setStatus("disconnected");
    setSpeaking(false);
    pendingInputRef.current = null;
    setPendingInput(null);
    resetPendingAssistant();
  }, [resetPendingAssistant]);

  const sendAudio = useCallback((chunk: ArrayBuffer) => {
    if (!micInputEnabledRef.current) return;
    serviceRef.current?.sendAudio(chunk);
  }, []);

  const sendAudioStreamEnd = useCallback(() => {
    pendingInputRef.current = null;
    setPendingInput(null);
    serviceRef.current?.sendAudioStreamEnd();
  }, []);

  const setMicInputEnabled = useCallback((enabled: boolean) => {
    micInputEnabledRef.current = enabled;
    if (!enabled) {
      pendingInputRef.current = null;
      setPendingInput(null);
    }
  }, []);

  const sendText = useCallback(
    (text: string) => {
      serviceRef.current?.sendText(text);

      const normalized = text.trim();
      if (!normalized || normalized.startsWith("[SYS_TRIGGER]") || normalized.startsWith("[HANDOFF]")) return;

      // Client-entered messages do not always produce inputTranscription
      // events, so record them immediately (ported from live). This keeps
      // typed turns above the persona response in chronological order.
      appendUserMessage(normalized);
    },
    [appendUserMessage]
  );

  const switchPersona = useCallback(
    (persona: PersonaInstruction, conversationContext?: string) => {
      setCurrentPersona(persona);
      const prev = personaRef.current;
      personaRef.current = persona;

      // P4.3 + Phase 2 tools: Reconnect when voice, VAD silence window, OR live tool
      // declarations change (e.g. Tutor ↔ Nurse, or exam-only stage → diagnostics stage);
      // otherwise update system instructions inline.
      const silenceChanged =
        getSilenceDurationForRole(prev?.roleKey) !== getSilenceDurationForRole(persona.roleKey);
      const toolsChanged = getToolsSignature(prev?.tools) !== getToolsSignature(persona.tools);
      if ((prev?.voiceName !== persona.voiceName || silenceChanged || toolsChanged) && tokenRef.current) {
        connect(tokenRef.current, persona)
          .then(() => {
            if (conversationContext) {
              serviceRef.current?.sendConversationContext(conversationContext);
            }
          })
          .catch((err: unknown) => {
            setError(err instanceof Error ? err.message : "Reconnection failed");
            setStatus("error");
          });
      } else if (serviceRef.current?.isConnected) {
        serviceRef.current.sendSystemInstruction(persona.systemInstruction, prev?.roleKey === persona.roleKey);
        if (conversationContext) {
          serviceRef.current.sendConversationContext(conversationContext);
        }
      }
    },
    [connect]
  );

  const sendContext = useCallback((context: string) => {
    serviceRef.current?.sendConversationContext(context);
  }, []);

  const sendPacingUpdate = useCallback((note: string) => {
    serviceRef.current?.sendPacingUpdate(note);
  }, []);

  const sendPanelStatusUpdate = useCallback((note: string) => {
    serviceRef.current?.sendPanelStatusUpdate?.(note);
  }, []);

  const sendToolResponse = useCallback((responses: LiveToolFunctionResponse[]) => {
    serviceRef.current?.sendToolResponse?.(responses);
  }, []);

  const interrupt = useCallback(() => {
    serviceRef.current?.interrupt();
    if (personaRef.current && pendingAssistantRef.current) {
      const filtered = filterLivePersonaText(pendingAssistantRef.current);
      if (!filtered.suppressed && filtered.text.trim()) {
        const p = personaRef.current;
        commitMessages([
          ...messagesRef.current,
          {
            id: `entry_${++entryIdCounterRef.current}`,
            role: "assistant" as const,
            content: `${filtered.text}…`,
            timestamp: new Date().toISOString(),
            stageIndex: stageIndexRef.current,
            displayRole: p.displayName,
            personaRoleKey: p.roleKey,
            portraitUrl: p.portraitUrl,
            status: "sent" as const,
          },
        ]);
      }
    }
    setSpeaking(false);
    pendingInputRef.current = null;
    setPendingInput(null);
    resetPendingAssistant();
  }, [commitMessages, resetPendingAssistant]);

  const setOnAudio = useCallback((cb: ((chunk: ArrayBuffer) => void) | null) => {
    onAudioRef.current = cb;
  }, []);

  const setOnInterrupted = useCallback((cb: (() => void) | null) => {
    onInterruptedRef.current = cb;
  }, []);

  const setOnToolCall = useCallback((cb: ((calls: LiveToolFunctionCall[]) => void) | null) => {
    onToolCallRef.current = cb;
  }, []);

  const setOnToolCallCancellation = useCallback((cb: ((ids: string[]) => void) | null) => {
    onToolCallCancellationRef.current = cb;
  }, []);

  return {
    status,
    isSpeaking,
    messages,
    pendingInput,
    currentPersona,
    error,
    connect,
    disconnect,
    sendAudio,
    sendAudioStreamEnd,
    setMicInputEnabled,
    sendText,
    switchPersona,
    sendContext,
    sendPacingUpdate,
    sendPanelStatusUpdate,
    sendToolResponse,
    interrupt,
    setOnAudio,
    setOnInterrupted,
    setOnToolCall,
    setOnToolCallCancellation,
    setModelAudioActive,
    setKnownPersonaNames,
    tokenUsage,
  };
}
