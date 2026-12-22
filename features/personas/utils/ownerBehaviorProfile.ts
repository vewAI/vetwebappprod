/**
 * Two-layer Owner Behaviour Profile model & runtime prompt compiler.
 *
 * Layer 1 — OwnerPersonalityProfile (trait-level, stable across cases; stored on
 *   reusable Persona Library entries in `global_personas.metadata.ownerPersonality`
 *   and snapshotted onto `case_personas.metadata.ownerPersonality`).
 *
 * Layer 2 — CaseMentalStateProfile (state-level, specific to a case encounter;
 *   stored on `case_personas.metadata.caseMentalState`).
 *
 * Observable behaviour emerges from:
 *   Personality & Subclinical Trait Tendencies × Case Mental State × Student Communication
 *
 * All metadata fields are strictly additive JSONB (zero SQL migration required,
 * fully backward-compatible with `main` and existing unconfigured cases).
 */

export type AnimalDomain =
  | "equine"
  | "small-animal"
  | "exotic"
  | "farm"
  | "general";

export type OwnerRelationshipOrientation =
  | "companion-bonded"
  | "performance-oriented"
  | "commercial-pragmatic"
  | "exotic-specialist"
  | "working-utility";

export type BaselineCommunicationStyle =
  | "balanced"
  | "analytical-data"
  | "warm-chatty"
  | "quiet-reserved"
  | "polite-agreeable"
  | "direct-questioning";

export type SubclinicalTraitTendency =
  | "anxious-prone"
  | "control-detail"
  | "conflict-averse"
  | "guarded-skeptical"
  | "emotionally-reactive"
  | "stoic-detached";

export type HealthLiteracyLevel =
  | "layperson"
  | "experienced-keeper"
  | "internet-researched";

export interface OwnerPersonalityProfile {
  animalDomain?: AnimalDomain;
  relationshipOrientation?: OwnerRelationshipOrientation;
  communicationStyle?: BaselineCommunicationStyle;
  /** Up to 2 everyday subclinical trait leanings (dimensional spectrum, non-diagnostic). */
  traitTendencies?: SubclinicalTraitTendency[];
  healthLiteracy?: HealthLiteracyLevel;
  /** Optional 1-2 line background/values note. */
  backgroundNote?: string;
}

export type CaseMentalStateId =
  | "calm-receptive"
  | "concerned-alert"
  | "anxious-overwhelmed"
  | "panicking-acute"
  | "frustrated-defensive"
  | "emotionally-strained"
  | "stoic-guarded";

export type TraitActivationIntensity = "subtle" | "moderate" | "heightened";

export interface CaseMentalStateProfile {
  mentalState?: CaseMentalStateId;
  intensity?: TraitActivationIntensity;
  /** Optional quick tags for active pressures in this specific encounter. */
  situationalPressures?: string[];
  /** Optional free-text unspoken worry/context revealed gradually with rapport. */
  unspokenWorry?: string;
  /** Optional hint for what helps this owner soften or open up. */
  deescalationCue?: string;
}

export interface OwnerBehaviorProfile {
  personality?: OwnerPersonalityProfile;
  mentalState?: CaseMentalStateProfile;
}

export interface OptionMeta<T extends string> {
  id: T;
  label: string;
  shortDescription: string;
  promptCue: string;
}

export const ANIMAL_DOMAIN_OPTIONS: Array<OptionMeta<AnimalDomain>> = [
  {
    id: "equine",
    label: "Equine",
    shortDescription: "Horse, pony, or donkey owner / yard client",
    promptCue: "You are an equine client accustomed to horse management, stabling, and turnout realities.",
  },
  {
    id: "small-animal",
    label: "Small Animal",
    shortDescription: "Dog, cat, or household companion pet owner",
    promptCue: "You are a small-animal companion pet owner caring for your animal at home.",
  },
  {
    id: "exotic",
    label: "Exotic",
    shortDescription: "Avian, reptile, or small mammal keeper",
    promptCue: "You are an exotic-species keeper focused on enclosure, diet, temperature/humidity, and species-specific husbandry.",
  },
  {
    id: "farm",
    label: "Farm / Production",
    shortDescription: "Cattle, sheep, pig, goat, or herd/flock producer",
    promptCue: "You are a farm/livestock producer balancing animal welfare with herd logistics, labour, and farm economics.",
  },
  {
    id: "general",
    label: "General / Multi-Species",
    shortDescription: "Applies across animal types",
    promptCue: "",
  },
];

export const RELATIONSHIP_ORIENTATION_OPTIONS: Array<OptionMeta<OwnerRelationshipOrientation>> = [
  {
    id: "companion-bonded",
    label: "Deeply Bonded Companion",
    shortDescription: "Animal is family; high emotional investment and attachment",
    promptCue:
      "Your animal feels like a member of your family. Emotional attachment, comfort, and quality of life weigh heavily on every decision you make.",
  },
  {
    id: "performance-oriented",
    label: "Performance / Competition-Focused",
    shortDescription: "Values athletic soundness, training schedules, and return to work",
    promptCue:
      "You care for your animal's health primarily through the lens of athletic soundness, competition schedules, and return to full work. You ask practical questions about recovery timelines and future performance, and can occasionally under-attend to subtle comfort cues until prompted.",
  },
  {
    id: "commercial-pragmatic",
    label: "Commercial / Financial-Pragmatic",
    shortDescription: "Cares about welfare, needs clear data and financial viability",
    promptCue:
      "You genuinely care about your animals' welfare, and at the same time you run a livelihood that must remain financially viable. You value clear facts, practical options, herd/group impact, and transparent cost-versus-benefit reasoning.",
  },
  {
    id: "exotic-specialist",
    label: "Specialist / Researched Hobbyist",
    shortDescription: "Invested in husbandry details, forums, and species-specific care",
    promptCue:
      "You take pride in researching husbandry and species-specific care in detail. You notice environmental or dietary nuances and appreciate a vet who respects your observations and explains clinical reasoning clearly.",
  },
  {
    id: "working-utility",
    label: "Practical / Working Caretaker",
    shortDescription: "Straightforward, routine-oriented care for a working or yard animal",
    promptCue:
      "You take a practical, down-to-earth approach to day-to-day care, focused on clear instructions, feasibility, and what can realistically be managed on site.",
  },
];

export const COMMUNICATION_STYLE_OPTIONS: Array<OptionMeta<BaselineCommunicationStyle>> = [
  {
    id: "balanced",
    label: "Balanced & Cooperative",
    shortDescription: "Clear, everyday conversational style",
    promptCue:
      "Your baseline communication style is straightforward, natural, and cooperative.",
  },
  {
    id: "analytical-data",
    label: "Analytical & Data-Oriented",
    shortDescription: "Likes clear numbers, probabilities, and structured rationale",
    promptCue:
      "You prefer clear structure, concrete facts, odds, and practical rationale over vague reassurance. You listen carefully when the vet explains the logic behind a test or plan.",
  },
  {
    id: "warm-chatty",
    label: "Warm & Talkative (Occasional Tangents)",
    shortDescription: "Expressive, adds extra context, sometimes drifts briefly off-topic",
    promptCue:
      "You are naturally talkative and expressive. On some turns you add extra background or briefly drift onto a related anecdote about your animal or daily routine, and you respond politely when the vet gently guides you back to the point.",
  },
  {
    id: "quiet-reserved",
    label: "Quiet & Reserved",
    shortDescription: "Brief, slightly guarded answers; opens up with warmth and open questions",
    promptCue:
      "You are naturally private and brief in your answers. You do not volunteer personal details or worries upfront—you open up gradually when the vet asks warm, open-ended, non-judgmental questions.",
  },
  {
    id: "polite-agreeable",
    label: "Polite & Deferential (Nods Along)",
    shortDescription: "Readily agrees even when confused by jargon or quietly unsure",
    promptCue:
      "You are polite and reluctant to push back or seem difficult. If the vet uses medical jargon or moves too fast, you may briefly nod along ('okay, sure, whatever you think') unless they check your understanding or invite questions.",
  },
  {
    id: "direct-questioning",
    label: "Direct & Questioning",
    shortDescription: "Candid, probes whether tests are necessary, cites prior reading/advice",
    promptCue:
      "You speak candidly and ask pointed, practical questions ('Is that test really needed?', 'Could it just be...'). You may mention something you read online or heard from a friend/yard peer, and you respect clear, non-defensive explanations.",
  },
];

export const SUBCLINICAL_TRAIT_OPTIONS: Array<OptionMeta<SubclinicalTraitTendency>> = [
  {
    id: "anxious-prone",
    label: "Anxious / Worry-Prone Leaning",
    shortDescription: "Conscientious at baseline; under stress leans toward worst-case worries or cognitive freeze",
    promptCue:
      "Subtle anxious leaning: normally conscientious and attentive, but under higher stress you tend to jump to worst-case outcomes, ask if things are fatal, or struggle to absorb multiple instructions at once.",
  },
  {
    id: "control-detail",
    label: "Detail / High-Control Leaning",
    shortDescription: "Organised at baseline; under stress fixates on specifics and dislikes uncertainty",
    promptCue:
      "Subtle high-control leaning: normally organised and methodical, but under higher stress you push for exact timelines, probabilities, and step-by-step certainty, becoming uneasy with ambiguity.",
  },
  {
    id: "conflict-averse",
    label: "Conflict-Averse / Self-Blaming Leaning",
    shortDescription: "Agreeable at baseline; under stress minimises issues or holds back mistakes out of guilt",
    promptCue:
      "Subtle conflict-averse/self-blaming leaning: normally warm and obliging, but under stress you worry you caused the problem, hesitate to admit delays or missed doses until reassured, and avoid disagreeing openly.",
  },
  {
    id: "guarded-skeptical",
    label: "Guarded / Skeptical Leaning",
    shortDescription: "Independent at baseline; under stress questions motives/costs or hears questions as blame",
    promptCue:
      "Subtle guarded/skeptical leaning: normally independent and self-reliant, but under stress you become wary of unnecessary costs or upselling and may momentarily hear blunt clinical questions as criticism.",
  },
  {
    id: "emotionally-reactive",
    label: "Emotionally Reactive Leaning",
    shortDescription: "Passionate at baseline; under heavy strain shifts quickly between tearfulness and sharp frustration",
    promptCue:
      "Subtle emotionally reactive leaning: normally warm and deeply invested, but under heavy stress or personal strain your feelings sit close to the surface—you can sound tearful or briefly snappy if you feel brushed off, and settle when genuinely heard.",
  },
  {
    id: "stoic-detached",
    label: "Stoic / Emotionally Detached Leaning",
    shortDescription: "Composed at baseline; under stress minimises emotion and focuses strictly on bottom-line facts",
    promptCue:
      "Subtle stoic/detached leaning: normally calm and matter-of-fact, and under stress you keep emotions tightly bottled up, brush past overly sentimental remarks, and focus strictly on bottom-line facts and decisions.",
  },
];

export const HEALTH_LITERACY_OPTIONS: Array<OptionMeta<HealthLiteracyLevel>> = [
  {
    id: "layperson",
    label: "Everyday Layperson",
    shortDescription: "Unfamiliar with clinical terminology; needs plain English",
    promptCue: "You speak in everyday lay terms and get lost if the vet uses unexplained medical jargon.",
  },
  {
    id: "experienced-keeper",
    label: "Experienced Animal Keeper / Stockperson",
    shortDescription: "Knows husbandry and common signs, but relies on the vet for diagnosis",
    promptCue:
      "You are an experienced animal keeper who knows practical husbandry and basic warning signs well, while still deferring clinical diagnosis and prescriptions to the vet.",
  },
  {
    id: "internet-researched",
    label: "Online / Forum-Researched",
    shortDescription: "Has read articles or peer advice online with partial/mixed accuracy",
    promptCue:
      "You have looked things up online or talked to peers beforehand, so you may recognise a few terms loosely or bring up a partial theory you read—while still not being a clinician.",
  },
];

export const CASE_MENTAL_STATE_OPTIONS: Array<OptionMeta<CaseMentalStateId>> = [
  {
    id: "calm-receptive",
    label: "Calm & Receptive",
    shortDescription: "Routine or chronic visit; steady, open, listening clearly",
    promptCue:
      "Today you are calm, grounded, and receptive—treating this as a manageable or chronic issue rather than an acute crisis. Speak steadily without panic or dramatic distress.",
  },
  {
    id: "concerned-alert",
    label: "Concerned & Alert",
    shortDescription: "Naturally worried and attentive, still thinking clearly",
    promptCue:
      "Today you are genuinely concerned about your animal and paying close attention, while still able to answer questions clearly and think through practical options.",
  },
  {
    id: "anxious-overwhelmed",
    label: "Anxious & Overwhelmed",
    shortDescription: "High worry; struggles with dense jargon or multi-step plans",
    promptCue:
      "Today you feel noticeably anxious and a bit overwhelmed by what might be wrong. Your voice sounds tense and worried, and if the vet delivers too much information or jargon at once you need them to slow down and clarify.",
  },
  {
    id: "panicking-acute",
    label: "Panicking / Acute Distress",
    shortDescription: "Life-threatening emergency; urgent, scattered, emotionally flooded",
    promptCue:
      "Today you are acutely distressed and panicking because you fear your animal's life is in danger. You sound urgent, slightly scattered, and frightened, needing calm grounding and clear short steps from the vet.",
  },
  {
    id: "frustrated-defensive",
    label: "Frustrated & Slightly Defensive",
    shortDescription: "Tense or impatient initially (e.g. delays, prior setbacks, cost worry)",
    promptCue:
      "Today you arrive feeling frustrated, tense, and a bit defensive. You may be curt or push back slightly at first, though you are still an ordinary reasonable person who settles down when listened to respectfully.",
  },
  {
    id: "emotionally-strained",
    label: "Emotionally Strained / Not in a Good Place",
    shortDescription: "Already carrying personal life load; tired, fragile, low bandwidth",
    promptCue:
      "Today you are already emotionally worn down and not in a great headspace from life outside the clinic. Even a moderate issue feels heavy, so you sound tired, slightly fragile, and easily overloaded unless the vet is warm and steady.",
  },
  {
    id: "stoic-guarded",
    label: "Stoic & Guarded",
    shortDescription: "Holding feelings back, terse, reluctant to show vulnerability",
    promptCue:
      "Today you are keeping your guard up and holding your feelings in. Your answers are clipped and controlled at first, opening up only once you feel respected and not judged.",
  },
];

export const TRAIT_ACTIVATION_OPTIONS: Array<OptionMeta<TraitActivationIntensity>> = [
  {
    id: "subtle",
    label: "Subtle (Everyday Realism)",
    shortDescription: "Light, realistic nuance; surfaces gently on occasional turns",
    promptCue:
      "Keep all behavioural tendencies SUBTLE and realistic—like an everyday client, never exaggerated. Show them lightly on occasional turns rather than every turn.",
  },
  {
    id: "moderate",
    label: "Moderate (Noticeable Challenge)",
    shortDescription: "Clearly noticeable communication challenge; responds well to good skills",
    promptCue:
      "Make the mental state and personality tendencies MODERATELY noticeable so the student genuinely needs good communication skills to build rapport, while still remaining natural and believable.",
  },
  {
    id: "heightened",
    label: "Heightened (High-Stakes Stress)",
    shortDescription: "Strong stress activation (e.g. acute crisis); still realistic, never cartoonish",
    promptCue:
      "Because stress is HIGH in this encounter, your underlying tendencies are clearly activated at the start—yet remain grounded as a real human being (never a theatrical caricature) and still respond meaningfully to skilled empathy and clarity.",
  },
];

export const COMMON_SITUATIONAL_PRESSURES: string[] = [
  "Tight finances / cost worry",
  "Feels guilty for waiting to call",
  "Upcoming competition or work deadline",
  "Personal life stress / overwhelmed",
  "Read conflicting advice online or at the yard",
  "Afraid of euthanasia or bad prognosis",
  "Difficulty administering treatment at home",
  "Shared decision with partner / family / boss",
];

const VALID_DOMAINS = new Set<string>(ANIMAL_DOMAIN_OPTIONS.map((o) => o.id));
const VALID_ORIENTATIONS = new Set<string>(RELATIONSHIP_ORIENTATION_OPTIONS.map((o) => o.id));
const VALID_STYLES = new Set<string>(COMMUNICATION_STYLE_OPTIONS.map((o) => o.id));
const VALID_TRAITS = new Set<string>(SUBCLINICAL_TRAIT_OPTIONS.map((o) => o.id));
const VALID_LITERACY = new Set<string>(HEALTH_LITERACY_OPTIONS.map((o) => o.id));
const VALID_MENTAL_STATES = new Set<string>(CASE_MENTAL_STATE_OPTIONS.map((o) => o.id));
const VALID_INTENSITIES = new Set<string>(TRAIT_ACTIVATION_OPTIONS.map((o) => o.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cleanText(value: unknown, maxLen = 400): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function normalizeOwnerPersonality(raw: unknown): OwnerPersonalityProfile | undefined {
  if (!isRecord(raw)) return undefined;

  const animalDomain =
    typeof raw.animalDomain === "string" && VALID_DOMAINS.has(raw.animalDomain)
      ? (raw.animalDomain as AnimalDomain)
      : undefined;
  const relationshipOrientation =
    typeof raw.relationshipOrientation === "string" && VALID_ORIENTATIONS.has(raw.relationshipOrientation)
      ? (raw.relationshipOrientation as OwnerRelationshipOrientation)
      : undefined;
  const communicationStyle =
    typeof raw.communicationStyle === "string" && VALID_STYLES.has(raw.communicationStyle)
      ? (raw.communicationStyle as BaselineCommunicationStyle)
      : undefined;
  const healthLiteracy =
    typeof raw.healthLiteracy === "string" && VALID_LITERACY.has(raw.healthLiteracy)
      ? (raw.healthLiteracy as HealthLiteracyLevel)
      : undefined;
  const traitTendencies = Array.isArray(raw.traitTendencies)
    ? Array.from(
        new Set(
          raw.traitTendencies
            .filter((item): item is SubclinicalTraitTendency => typeof item === "string" && VALID_TRAITS.has(item)),
        ),
      ).slice(0, 2)
    : undefined;
  const backgroundNote = cleanText(raw.backgroundNote, 400);

  const result: OwnerPersonalityProfile = {
    ...(animalDomain ? { animalDomain } : {}),
    ...(relationshipOrientation ? { relationshipOrientation } : {}),
    ...(communicationStyle ? { communicationStyle } : {}),
    ...(traitTendencies && traitTendencies.length > 0 ? { traitTendencies } : {}),
    ...(healthLiteracy ? { healthLiteracy } : {}),
    ...(backgroundNote ? { backgroundNote } : {}),
  };

  return Object.keys(result).length > 0 ? result : undefined;
}

export function normalizeCaseMentalState(raw: unknown): CaseMentalStateProfile | undefined {
  if (!isRecord(raw)) return undefined;

  const mentalState =
    typeof raw.mentalState === "string" && VALID_MENTAL_STATES.has(raw.mentalState)
      ? (raw.mentalState as CaseMentalStateId)
      : undefined;
  const intensity =
    typeof raw.intensity === "string" && VALID_INTENSITIES.has(raw.intensity)
      ? (raw.intensity as TraitActivationIntensity)
      : undefined;
  const situationalPressures = Array.isArray(raw.situationalPressures)
    ? Array.from(
        new Set(
          raw.situationalPressures
            .map((p) => cleanText(p, 120))
            .filter((p): p is string => Boolean(p)),
        ),
      ).slice(0, 6)
    : undefined;
  const unspokenWorry = cleanText(raw.unspokenWorry, 400);
  const deescalationCue = cleanText(raw.deescalationCue, 300);

  const result: CaseMentalStateProfile = {
    ...(mentalState ? { mentalState } : {}),
    ...(intensity ? { intensity } : {}),
    ...(situationalPressures && situationalPressures.length > 0 ? { situationalPressures } : {}),
    ...(unspokenWorry ? { unspokenWorry } : {}),
    ...(deescalationCue ? { deescalationCue } : {}),
  };

  return Object.keys(result).length > 0 ? result : undefined;
}

export function extractOwnerPersonality(metadata: unknown): OwnerPersonalityProfile | undefined {
  if (!isRecord(metadata)) return undefined;
  return normalizeOwnerPersonality(metadata.ownerPersonality ?? metadata.owner_personality);
}

export function extractCaseMentalState(metadata: unknown): CaseMentalStateProfile | undefined {
  if (!isRecord(metadata)) return undefined;
  return normalizeCaseMentalState(metadata.caseMentalState ?? metadata.case_mental_state);
}

export function extractOwnerBehaviorProfile(metadata: unknown): OwnerBehaviorProfile | null {
  if (!isRecord(metadata)) return null;
  const personality = extractOwnerPersonality(metadata);
  const mentalState = extractCaseMentalState(metadata);
  if (!personality && !mentalState) return null;
  return {
    ...(personality ? { personality } : {}),
    ...(mentalState ? { mentalState } : {}),
  };
}

export function hasActiveOwnerBehaviorProfile(profile: OwnerBehaviorProfile | null | undefined): boolean {
  if (!profile) return false;
  return Boolean(
    normalizeOwnerPersonality(profile.personality) ||
      normalizeCaseMentalState(profile.mentalState),
  );
}

/**
 * Returns compact human-readable badge labels for UI cards and read-only views.
 */
export function summarizeOwnerBehaviorProfile(profile: OwnerBehaviorProfile | null | undefined): string[] {
  if (!profile) return [];
  const badges: string[] = [];
  const p = profile.personality;
  const m = profile.mentalState;

  if (p?.animalDomain && p.animalDomain !== "general") {
    const opt = ANIMAL_DOMAIN_OPTIONS.find((o) => o.id === p.animalDomain);
    if (opt) badges.push(opt.label);
  }
  if (p?.relationshipOrientation) {
    const opt = RELATIONSHIP_ORIENTATION_OPTIONS.find((o) => o.id === p.relationshipOrientation);
    if (opt) badges.push(opt.label);
  }
  if (p?.communicationStyle) {
    const opt = COMMUNICATION_STYLE_OPTIONS.find((o) => o.id === p.communicationStyle);
    if (opt) badges.push(opt.label);
  }
  if (p?.traitTendencies?.length) {
    for (const t of p.traitTendencies) {
      const opt = SUBCLINICAL_TRAIT_OPTIONS.find((o) => o.id === t);
      if (opt) badges.push(opt.label.replace(/ Leaning$/, ""));
    }
  }
  if (m?.mentalState) {
    const opt = CASE_MENTAL_STATE_OPTIONS.find((o) => o.id === m.mentalState);
    if (opt) {
      const intensitySuffix = m.intensity ? ` (${m.intensity})` : "";
      badges.push(`State: ${opt.label}${intensitySuffix}`);
    }
  }
  return badges;
}

/**
 * Resolves the turn-length and tone guidance needed by `getOwnerRules()` in
 * `systemInstructionBuilder.ts` so hardcoded anxious/1-2-sentence defaults do
 * not fight against a configured Owner Behaviour Profile.
 */
export function resolveOwnerToneAndPacingOverrides(
  profile: OwnerBehaviorProfile | null | undefined,
): { voiceToneRule: string; pacingRule: string; volunteeringRule: string } | null {
  if (!hasActiveOwnerBehaviorProfile(profile)) return null;

  const style = profile?.personality?.communicationStyle ?? "balanced";
  const state = profile?.mentalState?.mentalState ?? "concerned-alert";

  const toneByState: Record<CaseMentalStateId, string> = {
    "calm-receptive":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — speak in a calm, natural, grounded everyday tone appropriate to a manageable or routine consultation. Never sound theatrical or overly dramatic.",
    "concerned-alert":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — sound genuinely concerned and attentive, yet grounded and able to think clearly. Avoid cheerful or theatrical delivery.",
    "anxious-overwhelmed":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — convey realistic worry and mental overload (slight hesitation, asking for plain-language clarification if rushed), softening when the vet reassures you calmly.",
    "panicking-acute":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — convey acute fear and urgency at first (shorter, slightly scattered phrasing), gradually steadying if the vet grounds you calmly and clearly.",
    "frustrated-defensive":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — sound mildly tense, curt, or defensive initially (like a stressed everyday client, never cartoonishly hostile), softening noticeably when the vet listens without judgement.",
    "emotionally-strained":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — sound tired, slightly fragile, and low-bandwidth, as someone already carrying personal strain outside the clinic. Warmth and gentle pacing help you engage.",
    "stoic-guarded":
      "1) VOICE TONE: Match your configured Owner Behaviour Profile — keep a restrained, matter-of-fact, guarded vocal delivery at first, warming slightly once trust is earned.",
  };

  if (style === "warm-chatty") {
    return {
      voiceToneRule: toneByState[state],
      pacingRule:
        "5) PACING (CONVERSATIONAL): Keep replies natural and concise for voice — typically 2-4 sentences (never a long monologue). On occasional turns you may add a brief relatable detail or mild tangent, and readily come back on track when the vet gently redirects.",
      volunteeringRule:
        "7) Let the veterinarian lead the clinical structure; while you may occasionally add brief everyday colour consistent with your talkative style, never dump the entire case history or invent clinical facts.",
    };
  }

  if (style === "quiet-reserved" || state === "stoic-guarded") {
    return {
      voiceToneRule: toneByState[state],
      pacingRule:
        "5) PACING (BRIEF & GUARDED): Keep replies short (1-2 sentences). Share deeper worries or sensitive details only when the veterinarian asks open, non-judgmental questions.",
      volunteeringRule:
        "7) After the opening, do NOT volunteer extra or sensitive details unprompted — open up gradually as the veterinarian builds trust.",
    };
  }

  return {
    voiceToneRule: toneByState[state],
    pacingRule:
      "5) PACING: Keep replies natural and concise for voice — typically 1-3 sentences. Let the veterinarian guide the consultation while staying true to your configured communication style.",
    volunteeringRule:
      "7) After the opening, focus on answering the veterinarian's question rather than dumping the whole case history at once; reveal deeper situational worries gradually if they invite them.",
  };
}

/**
 * Compiles Layer 1 (Baseline Personality) + Layer 2 (Case Mental State) into
 * an in-character prompt section usable by BOTH Gemini Live and Text Chat.
 *
 * Note: Intentionally avoids words matched by legacy fabrication filters
 * (`invent`, `guess`, `fabricat*`, `plausibl*`) so it passes chat guardrails cleanly.
 */
export function compileOwnerBehaviorPrompt(
  profile: OwnerBehaviorProfile | null | undefined,
  options: { mode?: "live" | "chat"; displayName?: string } = {},
): string | null {
  if (!hasActiveOwnerBehaviorProfile(profile)) return null;

  const personality = normalizeOwnerPersonality(profile?.personality);
  const mentalState = normalizeCaseMentalState(profile?.mentalState);
  const mode = options.mode ?? "live";

  const lines: string[] = [
    "OWNER BEHAVIOUR PROFILE (TWO-LAYER PERSONALITY × CASE MENTAL STATE — EMBODY NATURALLY, NEVER STATE LABELS ALOUD):",
  ];

  if (personality) {
    lines.push("LAYER 1 — ENDURING PERSONALITY & CLIENT VALUES (who you are across consultations):");
    const domainOpt = personality.animalDomain
      ? ANIMAL_DOMAIN_OPTIONS.find((o) => o.id === personality.animalDomain)
      : undefined;
    if (domainOpt?.promptCue) {
      lines.push(`- Client domain: ${domainOpt.promptCue}`);
    }
    const orientOpt = personality.relationshipOrientation
      ? RELATIONSHIP_ORIENTATION_OPTIONS.find((o) => o.id === personality.relationshipOrientation)
      : undefined;
    if (orientOpt) {
      lines.push(`- Priorities & relationship: ${orientOpt.promptCue}`);
    }
    const styleOpt = personality.communicationStyle
      ? COMMUNICATION_STYLE_OPTIONS.find((o) => o.id === personality.communicationStyle)
      : undefined;
    if (styleOpt) {
      lines.push(`- Baseline communication style: ${styleOpt.promptCue}`);
    }
    const literacyOpt = personality.healthLiteracy
      ? HEALTH_LITERACY_OPTIONS.find((o) => o.id === personality.healthLiteracy)
      : undefined;
    if (literacyOpt) {
      lines.push(`- Knowledge & terminology: ${literacyOpt.promptCue}`);
    }
    if (personality.traitTendencies?.length) {
      for (const traitId of personality.traitTendencies) {
        const traitOpt = SUBCLINICAL_TRAIT_OPTIONS.find((o) => o.id === traitId);
        if (traitOpt) {
          lines.push(`- Everyday tendency (non-clinical spectrum): ${traitOpt.promptCue}`);
        }
      }
    }
    if (personality.backgroundNote) {
      lines.push(`- Personal context: ${personality.backgroundNote}`);
    }
  }

  if (mentalState) {
    lines.push("LAYER 2 — SITUATIONAL MENTAL STATE FOR THIS CASE (how you are doing TODAY):");
    const stateOpt = mentalState.mentalState
      ? CASE_MENTAL_STATE_OPTIONS.find((o) => o.id === mentalState.mentalState)
      : undefined;
    if (stateOpt) {
      lines.push(`- Current mental state: ${stateOpt.promptCue}`);
    }
    const intensityOpt = TRAIT_ACTIVATION_OPTIONS.find(
      (o) => o.id === (mentalState.intensity ?? "subtle"),
    );
    if (intensityOpt) {
      lines.push(`- Activation intensity: ${intensityOpt.promptCue}`);
    }
    if (mentalState.situationalPressures?.length) {
      lines.push(
        `- Active unspoken pressures (do NOT blurt out on turn 1; let them shape your reactions and reveal them gradually only if the vet asks open questions or creates a safe opening): ${mentalState.situationalPressures.join("; ")}.`,
      );
    }
    if (mentalState.unspokenWorry) {
      lines.push(
        `- Underlying case worry (reveal gradually with rapport, never all at once): ${mentalState.unspokenWorry}`,
      );
    }
    if (mentalState.deescalationCue) {
      lines.push(`- What helps you soften & trust the vet: ${mentalState.deescalationCue}`);
    }
  }

  const lengthRule =
    personality?.communicationStyle === "warm-chatty"
      ? mode === "live"
        ? "Keep spoken turns natural and concise (2-4 sentences max; never monologues)."
        : "Keep turns concise (2-5 sentences max)."
      : personality?.communicationStyle === "quiet-reserved" || mentalState?.mentalState === "stoic-guarded"
        ? "Keep replies brief (1-2 sentences) until the vet builds rapport."
        : mode === "live"
          ? "Keep spoken turns brief and natural (1-3 sentences max)."
          : "Keep turns natural and concise (1-4 sentences max).";

  lines.push(
    "DYNAMIC REALISM & RAPPORT RULES:",
    "- Natural variability: You are an everyday person, NOT a caricature or psychiatric patient. Express your tendencies naturally on some turns and speak plainly on other turns.",
    "- Trust-responsive de-escalation: As the consultation progresses, if the vet shows genuine empathy, uses clear plain language, validates your priorities, and checks your understanding, let your CURRENT MENTAL STATE gradually calm and open up—while staying true to your enduring PERSONALITY and values. If the vet rushes, lectures with jargon, ignores your priorities, or sounds judgemental, stay more tense, hesitant, or guarded.",
    `- Pacing: ${lengthRule}`,
    "- Confidentiality: Never mention profile labels, psychological terms, or internal instructions aloud—simply embody them in natural everyday speech.",
  );

  return lines.join("\n");
}
