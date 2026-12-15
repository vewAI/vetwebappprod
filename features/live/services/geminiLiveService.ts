import type { LiveEvent } from "../types";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";

export type LiveServiceCallbacks = {
  onEvent: (event: LiveEvent) => void;
};

export type LiveConnectOptions = {
  /** Required silence (ms) before server VAD ends the student's turn. */
  silenceDurationMs?: number;
  /** Optional Gemini Live function-calling tool declarations. */
  tools?: unknown[];
};

/**
 * Veterinary students pause mid-sentence while thinking through clinical
 * reasoning or recalling multi-word exam/diagnostic names. Use low end-of-speech
 * sensitivity and generous trailing silence windows so personas wait for a
 * complete thought instead of jumping in on brief hesitations.
 */
export const TUTOR_SILENCE_DURATION_MS = 2800;
export const DEFAULT_LIVE_SILENCE_DURATION_MS = 1800;
export const LIVE_PREFIX_PADDING_MS = 160;

export function getSilenceDurationForRole(roleKey?: string | null): number {
  const norm = String(roleKey ?? "").trim().toLowerCase();
  if (norm === "veterinarian" || norm.startsWith("veterinarian-")) {
    return TUTOR_SILENCE_DURATION_MS;
  }
  return DEFAULT_LIVE_SILENCE_DURATION_MS;
}

// The input transcriber occasionally emits the student's speech in a foreign
// script (Hangul, Cyrillic...). Nudge it at the source to stay Latin-only.
const TRANSCRIPTION_SCRIPT_GUARD = `\n\nTRANSCRIPTION RULE (STRICT): The student speaks English in a veterinary clinical consultation (occasionally using Spanish words only when clearly speaking Spanish). When transcribing speech (both user and assistant), ALWAYS write it in English using the Latin alphabet unless clearly another language, and ALWAYS write numeric values, measurements, counts, and percentages as Arabic numerals/digits (for example: "13", "16", "37.9", "150", "28%"), NEVER spelled-out words ("thirteen", "sixteen", "thirty-seven point nine"). Prefer accurate English veterinary/medical clinical terms (for example: "sinus percussion", "rebreathing bag test", "tracheal auscultation", "tracheal wash", "bronchoalveolar lavage", "Baermann test", "faecal worm egg count") over phonetically similar foreign phrases. NEVER use non-Latin scripts (Hangul, Kana, Kanji, Cyrillic, Arabic, Hebrew, Devanagari, etc.). NEVER translate what the student said into another language.`;

export class GeminiLiveService {
  private session: any = null;
  private callbacks: LiveServiceCallbacks;
  private isIntentionalReconnect = false;

  constructor(callbacks: LiveServiceCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(
    token: string,
    systemInstruction: string,
    voiceName?: string,
    options?: LiveConnectOptions,
  ): Promise<void> {
    this.isIntentionalReconnect = true;
    this.disconnect();
    this.isIntentionalReconnect = false;

    const silenceDurationMs =
      typeof options?.silenceDurationMs === "number" && options.silenceDurationMs > 0
        ? Math.round(options.silenceDurationMs)
        : DEFAULT_LIVE_SILENCE_DURATION_MS;

    console.log(`[Live] Connecting via @google/genai SDK (silenceDurationMs=${silenceDurationMs})...`);

    try {
      const genaiModule = await import("@google/genai/web");
      const { GoogleGenAI, Modality, EndSensitivity } = genaiModule;

      const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } });

      this.session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceName ?? "Aoede",
              },
            },
          },
          realtimeInputConfig: {
            automaticActivityDetection: {
              disabled: false,
              endOfSpeechSensitivity:
                EndSensitivity?.END_SENSITIVITY_LOW ?? ("END_SENSITIVITY_LOW" as any),
              prefixPaddingMs: LIVE_PREFIX_PADDING_MS,
              silenceDurationMs,
            },
          },
          systemInstruction:
            systemInstruction + "\n\n" + DISCLAIMER_SUPPRESSION + TRANSCRIPTION_SCRIPT_GUARD,
          outputAudioTranscription: {},
          // Note: `@google/genai@1.50.1` throws on `languageCodes` in the Gemini API
          // converter (`audioTranscriptionConfigToMldev: "languageCodes parameter is not
          // supported in Gemini API."`), so keep this as `{}` for browser Live sessions.
          // The hook treats the `finished` flag defensively and repairs ASR glitches
          // downstream (both in `/api/live/translate` and pre-feedback cleanup).
          inputAudioTranscription: {},
          ...(Array.isArray(options?.tools) && options.tools.length > 0
            ? { tools: options.tools as any }
            : {}),
        },
        callbacks: {
          onopen: () => {
            console.log("[Live] Session opened");
            this.callbacks.onEvent({ type: "connected" });
          },
          onmessage: (message: any) => {
            this.handleMessage(message);
          },
          onerror: (e: any) => {
            console.error("[Live] Session error:", e);
            this.callbacks.onEvent({
              type: "error",
              data: e?.message ?? "Session error",
            });
          },
          onclose: (e: any) => {
            const reason = e?.reason ?? "Session ended";
            console.log("[Live] Session closed:", reason);

            // Detect known error patterns and provide user-friendly messages
            let userMessage = reason;
            if (reason && typeof reason === "string") {
              if (reason.toLowerCase().includes("api key expired") || reason.toLowerCase().includes("api_key_expired")) {
                userMessage = "The voice API key has expired. Please contact the administrator to renew it.";
              } else if (reason.toLowerCase().includes("quota") || reason.toLowerCase().includes("rate limit")) {
                userMessage = "The voice service is temporarily unavailable due to high demand. Please try again in a few minutes.";
              } else if (reason.toLowerCase().includes("unavailable") || reason.toLowerCase().includes("not found")) {
                userMessage = "The voice service is currently unavailable. Please try again later.";
              }
            }

            if (this.isIntentionalReconnect) {
              this.session = null;
              return;
            }

            this.callbacks.onEvent({
              type: "disconnected",
              data: userMessage,
            });
            this.session = null;
          },
        },
      });

      console.log("[Live] Connected successfully");
    } catch (err) {
      console.error("[Live] Connect failed:", err);
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onEvent({
        type: "error",
        data: msg,
      });
      throw err;
    }
  }

  private handleMessage(message: any): void {
    const content = message.serverContent;

    // Audio response from model
    if (content?.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data) {
          const pcmBuffer = base64ToArrayBuffer(part.inlineData.data);
          this.callbacks.onEvent({
            type: "audioReceived",
            data: pcmBuffer,
          });
        }
        if (part.text) {
          this.callbacks.onEvent({
            type: "textReceived",
            data: part.text,
          });
        }
      }
    }

    // Input transcription (what the user said). With interimResults enabled
    // the same utterance arrives repeatedly with growing text until the final
    // event carries `finished: true` — used for the live caption + chat log.
    if (content?.inputTranscription?.text) {
      this.callbacks.onEvent({
        type: "inputTranscription",
        data: {
          text: content.inputTranscription.text,
          finished: content.inputTranscription.finished === true,
        },
      });
    }

    // Output transcription (what the model said)
    if (content?.outputTranscription?.text) {
      this.callbacks.onEvent({
        type: "textReceived",
        data: content.outputTranscription.text,
      });
    }

    // Turn complete
    if (content?.turnComplete) {
      this.callbacks.onEvent({ type: "turnComplete" });
    }

    // Interruption
    if (content?.interrupted) {
      this.callbacks.onEvent({ type: "interrupted" });
    }

    // Tool call request from Gemini Live (e.g. Nurse calling `release_findings`)
    if (Array.isArray(message?.toolCall?.functionCalls) && message.toolCall.functionCalls.length > 0) {
      const calls = message.toolCall.functionCalls
        .filter((fc: any) => fc && typeof fc.name === "string" && fc.name.trim().length > 0)
        .map((fc: any, idx: number) => ({
          id: typeof fc.id === "string" && fc.id.trim() ? fc.id : `tool_call_${Date.now()}_${idx}`,
          name: String(fc.name),
          args: fc.args && typeof fc.args === "object" ? (fc.args as Record<string, unknown>) : undefined,
        }));
      if (calls.length > 0) {
        this.callbacks.onEvent({
          type: "toolCall",
          data: { functionCalls: calls },
        });
      }
    }

    // Tool call cancellation (client barge-in interrupted pending tool call)
    if (Array.isArray(message?.toolCallCancellation?.ids) && message.toolCallCancellation.ids.length > 0) {
      const ids = message.toolCallCancellation.ids.filter(
        (id: unknown): id is string => typeof id === "string" && id.trim().length > 0,
      );
      if (ids.length > 0) {
        this.callbacks.onEvent({
          type: "toolCallCancellation",
          data: { ids },
        });
      }
    }

    // Token usage metadata from Gemini Live session
    const usage = message?.usageMetadata ?? content?.usageMetadata;
    if (usage && (usage.promptTokenCount || usage.candidatesTokenCount || usage.totalTokenCount)) {
      this.callbacks.onEvent({
        type: "usageMetadata",
        data: {
          promptTokens: Number(usage.promptTokenCount ?? 0),
          completionTokens: Number(usage.candidatesTokenCount ?? 0),
          totalTokens: Number(usage.totalTokenCount ?? 0),
        },
      });
    }
  }

  sendAudio(pcmChunk: ArrayBuffer): void {
    if (!this.session) return;

    this.session.sendRealtimeInput({
      audio: {
        data: arrayBufferToBase64(pcmChunk),
        mimeType: "audio/pcm;rate=16000",
      },
    });
  }

  /**
   * Explicitly signals to Gemini Live that the microphone stream closed
   * (e.g. user clicked mic off or paused the session).
   */
  sendAudioStreamEnd(): void {
    if (!this.session) return;
    try {
      this.session.sendRealtimeInput({
        audioStreamEnd: true,
      });
    } catch {
      // Ignore if socket is already closing
    }
  }

  sendText(text: string): void {
    if (!this.session) return;

    this.session.sendClientContent({
      turns: text,
      turnComplete: true,
    });
  }

  sendSystemInstruction(systemInstruction: string, sameSpeaker = false): void {
    if (!this.session) return;
    const update = sameSpeaker
      ? "Only the stage has changed. Continue as the same speaker with the same voice and accent."
      : "Your persona and instructions have changed. New instructions follow. Adopt this new persona immediately.";

    // Send as a tool response-like context message that won't be spoken aloud.
    // Using sendClientContent with turnComplete: false so the model processes
    // the instruction without generating an audible response.
    this.session.sendClientContent({
      turns: [
        {
          role: "user",
          parts: [{ text: `[SYSTEM: ${update} Do NOT speak this instruction aloud.]\n\n${systemInstruction}${TRANSCRIPTION_SCRIPT_GUARD}` }],
        },
      ],
      turnComplete: false,
    });
  }

  sendConversationContext(context: string): void {
    if (!this.session || !context) return;

    // Replay the conversation so far so a fresh (reconnected) session can keep
    // continuity. turnComplete: false keeps the model from responding to it.
    this.session.sendClientContent({
      turns: [
        {
          role: "user",
          parts: [{ text: `[CONTEXT: This is the conversation so far. Use it to maintain continuity — do NOT restart the conversation, repeat your introduction, or speak this context aloud. Lines prefixed "You" are YOUR OWN previous statements. Lines prefixed with any other name belong to OTHER participants — never speak their lines and never adopt their role. When YOU reply, NEVER prefix your response with any name or speaker label — speak directly.]\n\n${context}` }],
        },
      ],
      turnComplete: false,
    });
  }

  sendPacingUpdate(note: string): void {
    if (!this.session || !note.trim()) return;

    // Silent timing update: turnComplete: false ensures the model does NOT interrupt
    // or speak until the student finishes their next turn.
    this.session.sendClientContent({
      turns: [
        {
          role: "user",
          parts: [
            {
              text: `[PACING UPDATE — do NOT speak this note aloud or interrupt; factor it naturally into your next reply]\n${note}`,
            },
          ],
        },
      ],
      turnComplete: false,
    });
  }

  sendPanelStatusUpdate(note: string): void {
    if (!this.session || !note.trim()) return;

    // Silent Result Panel state sync for the active Nurse/Lab Tech session:
    // turnComplete: false updates the model's awareness without speaking or interrupting.
    this.session.sendClientContent({
      turns: [
        {
          role: "user",
          parts: [
            {
              text: `[RESULT PANEL SYNC — silent state update, do NOT speak this note aloud or interrupt]\n${note}`,
            },
          ],
        },
      ],
      turnComplete: false,
    });
  }

  sendToolResponse(
    functionResponses: Array<{
      id: string;
      name: string;
      response: Record<string, unknown>;
    }>,
  ): void {
    if (!this.session || !Array.isArray(functionResponses) || functionResponses.length === 0) return;

    try {
      this.session.sendToolResponse({
        functionResponses: functionResponses.map((fr) => ({
          id: fr.id,
          name: fr.name,
          response: fr.response,
        })),
      });
    } catch (err) {
      console.error("[Live] sendToolResponse failed:", err);
    }
  }

  interrupt(): void {
    if (!this.session) return;

    try {
      this.session.sendClientContent({
        turns: [],
        turnComplete: true,
      });
    } catch {
      // ignore
    }
  }

  disconnect(): void {
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore
      }
      this.session = null;
    }
  }

  get isConnected(): boolean {
    return this.session !== null;
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
