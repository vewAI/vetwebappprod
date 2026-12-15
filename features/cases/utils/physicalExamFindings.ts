import { PHYS_SYNONYMS } from "@/features/chat/services/physFinder";
import {
  CANONICAL_AUSCULTATION_AT_REST,
  CANONICAL_AUSCULTATION_REBREATHING,
  isBareClinicalHeading,
} from "@/features/live/utils/resultPanelGrouping";

export type FindingsEntry = {
  label: string;
  value: string;
  strict?: boolean;
  category?: string;
  referenceRange?: string;
};

const strictLine = /^\s*-\s+([^:\n]{1,100}):\s*(.+)$/;
const legacyPrefix = /^(heart rate|hr|respiratory rate|rr|(?:rectal )?temp(?:erature)?|mucous membranes?|mm|capillary refill time|crt|gut sounds|borborygmi|nasal discharge|body condition score|bcs|demeanou?r|hydration|lymph nodes?|abdominal palpation)\s+(.+)$/i;

export type ExamWarning = { line: number; message: string };

/** Both the live lookup and the optional author preview use this reader.
 * Keep consecutive legacy lines together for tables and paired headings. */
export function extractFindingsEntries(text: string, warnings?: ExamWarning[]): FindingsEntry[] {
  const entries: FindingsEntry[] = [];
  const legacy: string[] = [];
  const seen = new Set<string>();
  const flush = () => {
    if (legacy.length) entries.push(...parseLegacyLines(legacy.join("\n")));
    legacy.length = 0;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim()) return;
    const match = raw.trim().match(strictLine);
    const label = match?.[1].trim();
    const value = match?.[2].trim();
    const warn = (message: string) => warnings?.push({ line: index + 1, message });
    if (!label || !value) {
      warn("Check the format. Use - Parameter: Result");
      legacy.push(raw);
      return;
    }
    flush();
    entries.push({ label, value, strict: true });
    if (!warnings) return;
    const key = label.toLowerCase();
    if (seen.has(key)) warn("Repeated parameter. Only the first result will be shown.");
    seen.add(key);
    if (key === "rectal") warn("Specify rectal temperature or rectal palpation.");
    else if (!Object.values(PHYS_SYNONYMS).some(aliases => aliases.some(alias =>
      (" " + key.replace(/[^a-z0-9]+/g, " ") + " ").includes(" " + alias + " ")
    ))) warn("Unrecognised parameter. Check the name before saving.");
    if (key === value.toLowerCase()) warn("Parameter and result are identical.");
  });
  flush();
  return entries;
}

// Extract labelled pairs from JSON-as-text records ("glucose": "3.8 ...").
export function extractLabelledPairs(text: string): FindingsEntry[] {
  const pairs: FindingsEntry[] = [];
  const jsonRe = /["']([a-z0-9_\- ]{2,48})["']\s*:\s*["']([^"']*)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonRe.exec(text))) {
    const label = m[1].replace(/_/g, " ").trim();
    const value = m[2].trim();
    if (label) pairs.push({ label, value });
  }
  return pairs;
}

export function splitCompoundEntries(entries: FindingsEntry[]): FindingsEntry[] {
  const result: FindingsEntry[] = [];

  for (const entry of entries) {
    let val = entry.value;

    // 1. Check if an entry embeds digital pulse
    const digitalPulseMatch = val.match(/,\s*(?:(palmar|plantar)\s+)?digital\s+pulses?[:\s]+([^,;]+)/i);
    let digitalPulseEntry: FindingsEntry | null = null;
    if (digitalPulseMatch) {
      digitalPulseEntry = {
        label: "Digital pulse",
        value: digitalPulseMatch[2].trim(),
      };
      val = val.replace(digitalPulseMatch[0], "").trim();
    }

    // 2. Check if an entry (e.g. Heart rate) embeds peripheral pulse
    // Patterns:
    // ", pulses strong and synchronous"
    // ", peripheral pulse: strong"
    // ", pulses: strong, regular"
    // ", pulse strong and regular"
    const pulseMatch = val.match(/,\s*(?:(peripheral|arterial|facial)\s+)?pulses?[:\s]+([^,;]+(?:,\s*(?:regular|synchronous|equal|strong|weak|bounding))?)/i);
    let pulseEntry: FindingsEntry | null = null;
    if (pulseMatch) {
      pulseEntry = {
        label: pulseMatch[1] ? `${capitalizeLabel(pulseMatch[1])} pulse` : "Pulse",
        value: pulseMatch[2].trim(),
      };
      val = val.replace(pulseMatch[0], "").trim();
    }

    // 3. Check if an entry embeds respiratory rate
    const rrMatch = val.match(/,\s*(?:respiratory\s+rate|respiration|rr)[:\s]+([^,;]+)/i);
    let rrEntry: FindingsEntry | null = null;
    if (rrMatch) {
      rrEntry = {
        label: "Respiratory rate",
        value: rrMatch[1].trim(),
      };
      val = val.replace(rrMatch[0], "").trim();
    }

    // 4. Check if an entry embeds temperature
    const tempMatch = val.match(/,\s*(?:rectal\s+)?temp(?:erature)?[:\s]+([^,;]+)/i);
    let tempEntry: FindingsEntry | null = null;
    if (tempMatch) {
      tempEntry = {
        label: "Temperature",
        value: tempMatch[1].trim(),
      };
      val = val.replace(tempMatch[0], "").trim();
    }

    // Push the cleaned original entry
    result.push({
      ...entry,
      value: val.replace(/^[,\s;]+|[,\s;]+$/g, "").trim(),
    });

    if (pulseEntry) result.push(pulseEntry);
    if (digitalPulseEntry) result.push(digitalPulseEntry);
    if (rrEntry) result.push(rrEntry);
    if (tempEntry) result.push(tempEntry);
  }

  return result;
}

// Findings are stored as "Label: value" entries separated by newlines and/or
// " - " bullets — often ALL inside a single line, or as JSON-as-text. Split
// into granular entries so revealing one match never exposes the whole dataset.
function parseLegacyLines(findingsText: string): FindingsEntry[] {
  const text = String(findingsText || "").trim();
  if (!text) return [];
  // JSON-shaped records first (quoted keys are the giveaway).
  if (text.startsWith("{") || /["'][a-z0-9_\- ]{2,48}["']\s*:/.test(text)) {
    const jsonPairs = extractLabelledPairs(text);
    if (jsonPairs.length > 0) return splitCompoundEntries(jsonPairs);
  }
  const entries: FindingsEntry[] = [];
  const rawLines = text.split(/\r?\n/);
  const nonTableLines: string[] = [];

  // Extract markdown pipe-table rows first (taking measured patient value col, never reference range col)
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes("|")) {
      const cols = trimmed.split("|").map((c) => c.trim()).filter(Boolean);
      if (cols.length >= 2) {
        if (/^[-:\s|]+$/.test(trimmed)) continue;
        if (/^(?:parameter|finding|system|test|vital|exam(?:ination)?)\b/i.test(cols[0]) && /\b(?:value|result|finding|measured|patient)\b/i.test(cols[1])) {
          continue;
        }
        entries.push({
          label: cols[0],
          value: cols[1],
          ...(cols.length >= 3 && cols[2] ? { referenceRange: cols[2] } : {}),
        });
        continue;
      }
    }
    nonTableLines.push(trimmed);
  }

  const remainingText = nonTableLines.join("\n").trim();
  if (!remainingText) {
    return splitCompoundEntries(entries);
  }

  // Split on semicolons ONLY when followed by a new "Label:" pair — never split
  // prose clauses inside a single finding value (e.g. "Resting lungs normal; rebreathing induces cough").
  const preprocessed = remainingText
    .replace(/;\s*(?=[A-Za-z][^;:\n]{1,60}:)/g, "\n")
    .replace(/,\s*(?=(?:HR|Heart rate|RR|Resp(?:iratory)? rate|Temp(?:erature)?|Pulses?|Peripheral pulses?|Digital pulses?|Mucous membranes?|CRT|MM|Gut sounds?|Borborygmi|Muscles?|Musculoskeletal|Tracheal auscultation|Rebreathing(?: bag| exam(?:ination)?)?)\s*:)/gi, "\n");
  // Split on newlines and bullet separators (" - "), but NEVER split numeric ranges like "8 - 16 breaths/min".
  const parts = preprocessed
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<!\d)\s+-\s+(?!\d)/));

  let pendingHeading: string | null = null;
  for (const partRaw of parts) {
    const part = partRaw.trim().replace(/^[-*•]\s*/, "");
    if (!part) continue;
    const colonIdx = part.indexOf(":");
    if (colonIdx > 0 && colonIdx <= 100) {
      const label = part.slice(0, colonIdx).trim();
      const value = part.slice(colonIdx + 1).trim();
      if (!value && isBareClinicalHeading(label)) {
        pendingHeading = label;
        continue;
      }
      pendingHeading = null;
      entries.push({ label, value });
    } else {
      const pulseHead = part.match(/^(?:(peripheral|arterial|facial)\s+)?pulses?\s+(.+)$/i);
      const digHead = part.match(/^(?:(palmar|plantar)\s+)?digital\s+pulses?\s+(.+)$/i);
      if (digHead) {
        pendingHeading = null;
        entries.push({ label: "Digital pulse", value: digHead[2].trim() });
      } else if (pulseHead) {
        pendingHeading = null;
        entries.push({ label: pulseHead[1] ? `${capitalizeLabel(pulseHead[1])} pulse` : "Pulse", value: pulseHead[2].trim() });
      } else if (isBareClinicalHeading(part)) {
        // Hold bare heading (e.g. "Rebreathing examination", "Auscultation at rest") to pair
        // with the next line's finding value — never emit a duplicate `label === label` row.
        pendingHeading = part;
      } else if (pendingHeading) {
        entries.push({ label: pendingHeading, value: part });
        pendingHeading = null;
      } else if (/\brebreath/i.test(part)) {
        entries.push({ label: CANONICAL_AUSCULTATION_REBREATHING, value: part });
      } else if (
        /\b(?:bronchovesicular|vesicular|lung\s+sounds?|breath\s+sounds?|audible\s+at\s+rest|crackles?|wheezes?|pleural\s+friction)\b/i.test(
          part,
        ) &&
        !/\b(?:trachea|cardiac|heart|murmur|s1|s2)\b/i.test(part)
      ) {
        entries.push({ label: CANONICAL_AUSCULTATION_AT_REST, value: part });
      } else {
        const split = part.match(legacyPrefix);
        entries.push(split
          ? { label: split[1], value: split[2].trim() }
          : { label: part, value: "" });
      }
    }
  }
  return splitCompoundEntries(entries);
}

export function capitalizeLabel(label: string): string {
  const clean = label.trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
