"use client";

import React from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ANIMAL_DOMAIN_OPTIONS,
  CASE_MENTAL_STATE_OPTIONS,
  COMMON_SITUATIONAL_PRESSURES,
  COMMUNICATION_STYLE_OPTIONS,
  HEALTH_LITERACY_OPTIONS,
  RELATIONSHIP_ORIENTATION_OPTIONS,
  SUBCLINICAL_TRAIT_OPTIONS,
  TRAIT_ACTIVATION_OPTIONS,
  type AnimalDomain,
  type BaselineCommunicationStyle,
  type CaseMentalStateId,
  type CaseMentalStateProfile,
  type HealthLiteracyLevel,
  type OwnerPersonalityProfile,
  type OwnerRelationshipOrientation,
  type SubclinicalTraitTendency,
  type TraitActivationIntensity,
} from "@/features/personas/utils/ownerBehaviorProfile";

const UNSET_VALUE = "__unset__";

interface OwnerPersonalityFieldsProps {
  value: OwnerPersonalityProfile | undefined;
  onChange: (next: OwnerPersonalityProfile | undefined) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function OwnerPersonalityFields({
  value,
  onChange,
  disabled = false,
  compact = false,
}: OwnerPersonalityFieldsProps) {
  const current: OwnerPersonalityProfile = value ?? {};
  const selectedTraits = current.traitTendencies ?? [];

  const updateField = <K extends keyof OwnerPersonalityProfile>(
    key: K,
    fieldValue: OwnerPersonalityProfile[K],
  ) => {
    const next: OwnerPersonalityProfile = { ...current };
    if (
      fieldValue === undefined ||
      (typeof fieldValue === "string" && !fieldValue.trim()) ||
      (Array.isArray(fieldValue) && fieldValue.length === 0)
    ) {
      delete next[key];
    } else {
      next[key] = fieldValue;
    }
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };

  const toggleTrait = (traitId: SubclinicalTraitTendency) => {
    if (disabled) return;
    if (selectedTraits.includes(traitId)) {
      updateField(
        "traitTendencies",
        selectedTraits.filter((id) => id !== traitId),
      );
      return;
    }
    if (selectedTraits.length >= 2) {
      // Replace the oldest trait so at most 2 subtle leanings remain active
      updateField("traitTendencies", [selectedTraits[1], traitId]);
      return;
    }
    updateField("traitTendencies", [...selectedTraits, traitId]);
  };

  return (
    <div className={`space-y-3 ${compact ? "text-xs" : "text-sm"}`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label className="text-xs font-medium">Animal Domain</Label>
          <Select
            disabled={disabled}
            value={current.animalDomain ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField("animalDomain", v === UNSET_VALUE ? undefined : (v as AnimalDomain))
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Default / General" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (unspecified)</SelectItem>
              {ANIMAL_DOMAIN_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label className="text-xs font-medium">Animal Relationship &amp; Priorities</Label>
          <Select
            disabled={disabled}
            value={current.relationshipOrientation ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField(
                "relationshipOrientation",
                v === UNSET_VALUE ? undefined : (v as OwnerRelationshipOrientation),
              )
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Select priorities" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (unspecified)</SelectItem>
              {RELATIONSHIP_ORIENTATION_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {current.relationshipOrientation && (
            <p className="text-[11px] text-muted-foreground mt-1">
              {RELATIONSHIP_ORIENTATION_OPTIONS.find((o) => o.id === current.relationshipOrientation)?.shortDescription}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label className="text-xs font-medium">Baseline Communication Style</Label>
          <Select
            disabled={disabled}
            value={current.communicationStyle ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField(
                "communicationStyle",
                v === UNSET_VALUE ? undefined : (v as BaselineCommunicationStyle),
              )
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Balanced / Default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (unspecified)</SelectItem>
              {COMMUNICATION_STYLE_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {current.communicationStyle && (
            <p className="text-[11px] text-muted-foreground mt-1">
              {COMMUNICATION_STYLE_OPTIONS.find((o) => o.id === current.communicationStyle)?.shortDescription}
            </p>
          )}
        </div>

        <div>
          <Label className="text-xs font-medium">Animal / Health Literacy</Label>
          <Select
            disabled={disabled}
            value={current.healthLiteracy ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField(
                "healthLiteracy",
                v === UNSET_VALUE ? undefined : (v as HealthLiteracyLevel),
              )
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Everyday Layperson" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (unspecified)</SelectItem>
              {HEALTH_LITERACY_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium">
            Subtle Everyday Trait Tendencies (optional, up to 2)
          </Label>
          <span className="text-[11px] text-muted-foreground">
            Everyday spectrum — amplified only under case stress
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {SUBCLINICAL_TRAIT_OPTIONS.map((trait) => {
            const active = selectedTraits.includes(trait.id);
            return (
              <button
                key={trait.id}
                type="button"
                disabled={disabled}
                onClick={() => toggleTrait(trait.id)}
                title={trait.shortDescription}
                className={`px-2.5 py-1 rounded-full text-xs border transition-colors text-left ${
                  active
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
                } ${disabled ? "opacity-60 cursor-default" : ""}`}
              >
                {trait.label.replace(/ Leaning$/, "")}
              </button>
            );
          })}
        </div>
        {selectedTraits.length > 0 && (
          <div className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            {selectedTraits.map((id) => {
              const info = SUBCLINICAL_TRAIT_OPTIONS.find((o) => o.id === id);
              return info ? (
                <p key={id}>
                  <strong>{info.label}:</strong> {info.shortDescription}
                </p>
              ) : null;
            })}
          </div>
        )}
      </div>

      <div>
        <Label className="text-xs font-medium">Enduring Background / Values Note (optional)</Label>
        <Input
          disabled={disabled}
          value={current.backgroundNote ?? ""}
          onChange={(e) => updateField("backgroundNote", e.target.value)}
          placeholder='e.g. "Dairy producer who cares about welfare but must justify every cost with data."'
          className="mt-1 text-xs"
        />
      </div>
    </div>
  );
}

interface CaseMentalStateFieldsProps {
  value: CaseMentalStateProfile | undefined;
  onChange: (next: CaseMentalStateProfile | undefined) => void;
  disabled?: boolean;
}

export function CaseMentalStateFields({
  value,
  onChange,
  disabled = false,
}: CaseMentalStateFieldsProps) {
  const current: CaseMentalStateProfile = value ?? {};
  const selectedPressures = current.situationalPressures ?? [];

  const updateField = <K extends keyof CaseMentalStateProfile>(
    key: K,
    fieldValue: CaseMentalStateProfile[K],
  ) => {
    const next: CaseMentalStateProfile = { ...current };
    if (
      fieldValue === undefined ||
      (typeof fieldValue === "string" && !fieldValue.trim()) ||
      (Array.isArray(fieldValue) && fieldValue.length === 0)
    ) {
      delete next[key];
    } else {
      next[key] = fieldValue;
    }
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };

  const togglePressure = (pressure: string) => {
    if (disabled) return;
    if (selectedPressures.includes(pressure)) {
      updateField(
        "situationalPressures",
        selectedPressures.filter((item) => item !== pressure),
      );
    } else {
      updateField("situationalPressures", [...selectedPressures, pressure]);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label className="text-xs font-medium">Mental &amp; Emotional State (This Case)</Label>
          <Select
            disabled={disabled}
            value={current.mentalState ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField("mentalState", v === UNSET_VALUE ? undefined : (v as CaseMentalStateId))
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Default (standard)" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (legacy case behaviour)</SelectItem>
              {CASE_MENTAL_STATE_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {current.mentalState && (
            <p className="text-[11px] text-muted-foreground mt-1">
              {CASE_MENTAL_STATE_OPTIONS.find((o) => o.id === current.mentalState)?.shortDescription}
            </p>
          )}
        </div>

        <div>
          <Label className="text-xs font-medium">Stress / Trait Activation Intensity</Label>
          <Select
            disabled={disabled}
            value={current.intensity ?? UNSET_VALUE}
            onValueChange={(v) =>
              updateField(
                "intensity",
                v === UNSET_VALUE ? undefined : (v as TraitActivationIntensity),
              )
            }
          >
            <SelectTrigger className="mt-1">
              <SelectValue placeholder="Subtle (default)" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_VALUE}>Default (Subtle)</SelectItem>
              {TRAIT_ACTIVATION_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {current.intensity && (
            <p className="text-[11px] text-muted-foreground mt-1">
              {TRAIT_ACTIVATION_OPTIONS.find((o) => o.id === current.intensity)?.shortDescription}
            </p>
          )}
        </div>
      </div>

      <div>
        <Label className="text-xs font-medium">
          Active Situational Pressures (optional — revealed gradually with rapport)
        </Label>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {COMMON_SITUATIONAL_PRESSURES.map((pressure) => {
            const active = selectedPressures.includes(pressure);
            return (
              <button
                key={pressure}
                type="button"
                disabled={disabled}
                onClick={() => togglePressure(pressure)}
                className={`px-2.5 py-1 rounded-full text-[11px] border transition-colors ${
                  active
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
                } ${disabled ? "opacity-60 cursor-default" : ""}`}
              >
                {pressure}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <Label className="text-xs font-medium">Unspoken Case Worry / Headspace (optional)</Label>
        <Textarea
          disabled={disabled}
          value={current.unspokenWorry ?? ""}
          onChange={(e) => updateField("unspokenWorry", e.target.value)}
          rows={2}
          placeholder='e.g. "Quietly worried they waited too long; recently lost another horse and is not in a great headspace."'
          className="mt-1 text-xs"
        />
      </div>

      <div>
        <Label className="text-xs font-medium">What Helps Them Soften / Open Up (optional)</Label>
        <Input
          disabled={disabled}
          value={current.deescalationCue ?? ""}
          onChange={(e) => updateField("deescalationCue", e.target.value)}
          placeholder='e.g. "Validating their worry, avoiding jargon, and outlining clear step-by-step costs."'
          className="mt-1 text-xs"
        />
      </div>
    </div>
  );
}
