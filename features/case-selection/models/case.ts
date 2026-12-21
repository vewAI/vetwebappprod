import type { CaseMediaItem } from "@/features/cases/models/caseMedia";
import type { CasePersonaInstructions } from "@/features/cases/utils/casePersonaFields";
import type { StructuredFindingBlock } from "@/features/cases/models/structuredFindings";

export type Case = {
    id: string
    title: string
    description: string
    species: string
    condition: string
    category: string
    difficulty: "Easy" | "Medium" | "Hard"
    estimatedTime: number
    imageUrl: string
    gifUrl?: string
    tags?: string[]
    isPublished?: boolean
    isArchived?: boolean
    createdAt?: string
    updatedAt?: string
    creatorUserId?: string
    creatorName?: string
    authorName?: string
    institutionName?: string
    media?: CaseMediaItem[]
    ownerBackground?: string
    physicalExamFindings?: string
    learningObjectives?: string
    diagnosticFindings?: string
    /** Per-test diagnostic chunks from `cases.settings.structured_findings`. */
    structuredFindings?: StructuredFindingBlock[]
    /** Formatted clinical knowledge base text from `cases.settings.knowledge_base` (Tutor & Feedback). */
    knowledgeBase?: string
    details?: string
    patientName?: string
    patientBreed?: string
    patientAge?: string
    patientSex?: string
    personaInstructions?: CasePersonaInstructions
    selectedPersonaRoles?: string[]
};
