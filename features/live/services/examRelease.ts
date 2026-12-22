import type { FindingsEntry } from "@/features/cases/utils/physicalExamFindings";

// These observations can share an authoring paragraph, but each needs its own request.
export const examFields = [
  { label: "Rectal palpation", pattern: /\b(?:(?:trans)?rectal (?:exam\w*|palp\w*)|per rectum)\b/i, diagnostic: true },
  { label: "Nasogastric intubation", pattern: /\b(?:ngt|ng tube|naso[- ]?gastric (?:tube|intubation|reflux)|gastric intubation|stomach tube|gastric reflux)\b/i, diagnostic: true },
  { label: "Abdominocentesis", pattern: /\b(?:abdominocentesis|abdominal (?:tap|centesis)|belly tap|peritoneal tap|abdo[- ]centesis)\b/i, diagnostic: true },
  { label: "Gut sounds", pattern: /\b(?:(?:gut|gi|gastrointestinal|bowel|abdominal|intestinal) (?:sounds?|auscultation|motility)|borborygmi|peristalsis)\b/i },
  { label: "Digital pulses", pattern: /\b(?:digital|palmar|plantar|hoof|foot) (?:arterial )?pulses?\b/i },
  { label: "Dorsal hoof walls", pattern: /\b(?:dorsal hoof walls?|hoof (?:wall )?(?:temperature|heat)|heat (?:in|of) (?:the )?(?:feet|hooves|hoof walls?))\b/i },
  { label: "Hoof testers", pattern: /\bhoof test(?:ers?|ing)\b/i },
  { label: "Faeces", pattern: /\b(?:faeces|feces|droppings|manure)\b/i },
];

export function examField(text: string) {
  return examFields.find(f => f.pattern.test(text));
}

// Split before matching, including when the current question concerns another system.
export function separateExamFields(entry: FindingsEntry): FindingsEntry[] {
  const heading = examField(entry.label);
  if (!examField(entry.value)) return [entry];
  // Faeces described as part of a rectal exam are still a rectal finding.
  if (heading?.diagnostic && !/[.;]\s+/.test(entry.value)) return [entry];
  const parts = entry.value.split(/(?<=[.;])\s+|,\s+(?=(?:ngt|abdominocentesis|rectal palpation|dorsal hoof|hoof testers|digital pulses|nasogastric|gut sounds)\b)/i);
  const grouped = new Map<string, string[]>();
  for (const part of parts) {
    const field = examField(part);
    const label = field?.label ?? heading?.label ?? entry.label;
    const stripped = field ? part.replace(field.pattern, (name, start) => start === 0 ? "" : name)
      .replace(/^\s*(?::|are\b|is\b|has\b|yields\b)?\s*/i, "") : part;
    const values = grouped.get(label) ?? [];
    values.push(stripped || part);
    grouped.set(label, values);
  }
  return Array.from(grouped, ([label, values]) => ({
    ...entry, label, value: values.join(" ").replace(/\s+if performed(?=\.?$)/i, ""),
  }));
}

export function hidePendingProcedures(text: string): string {
  return text.split(/\r?\n/).map(line => line.split(/(?<=[.;])\s+/)
    .filter(part => !examFields.some(f => f.diagnostic && f.pattern.test(part))).join(" ")).join("\n");
}
