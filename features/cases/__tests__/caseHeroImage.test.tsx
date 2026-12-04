import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  CaseHeroImage,
  normalizeHeroImageUrlInput,
  validateCaseImageFile,
} from "@/features/cases/components/CaseHeroImage";

describe("CaseHeroImage", () => {
  it("hides the edit pencil icon when not in edit mode", () => {
    const html = renderToStaticMarkup(
      <CaseHeroImage
        caseId="coughing-horse"
        imageUrl="https://example.com/horse.jpg"
        editable={false}
        onChangeUrl={vi.fn()}
      />,
    );

    expect(html).toContain("horse.jpg");
    expect(html).not.toContain('data-testid="edit-case-cover-button"');
    expect(html).not.toContain("Edit case cover picture");
  });

  it("renders nothing in read-only mode when no image is set", () => {
    const html = renderToStaticMarkup(
      <CaseHeroImage
        caseId="coughing-horse"
        imageUrl=""
        editable={false}
        onChangeUrl={vi.fn()}
      />,
    );

    expect(html).toBe("");
  });

  it("shows the edit pencil icon overlay on the cover picture in edit mode", () => {
    const html = renderToStaticMarkup(
      <CaseHeroImage
        caseId="coughing-horse"
        imageUrl="https://example.com/horse.jpg"
        editable={true}
        onChangeUrl={vi.fn()}
      />,
    );

    expect(html).toContain("horse.jpg");
    expect(html).toContain('data-testid="edit-case-cover-button"');
    expect(html).toContain('aria-label="Edit case cover picture"');
  });

  it("shows an Add cover picture placeholder and edit icon in edit mode when empty", () => {
    const html = renderToStaticMarkup(
      <CaseHeroImage
        caseId="coughing-horse"
        imageUrl=""
        editable={true}
        onChangeUrl={vi.fn()}
      />,
    );

    expect(html).toContain("Add cover picture");
    expect(html).toContain('data-testid="edit-case-cover-button"');
  });

  it("renders file upload, URL input, and Auto-generate controls when the editor modal is open", () => {
    const html = renderToStaticMarkup(
      <CaseHeroImage
        caseId="coughing-horse"
        imageUrl="https://example.com/horse.jpg"
        editable={true}
        onChangeUrl={vi.fn()}
        onAutoGenerate={vi.fn()}
        modalOpen={true}
      />,
    );

    expect(html).toContain("Edit Case Cover Picture");
    expect(html).toContain("Choose image file");
    expect(html).toContain("Or paste an image link (URL)");
    expect(html).toContain("Apply link");
    expect(html).toContain("Auto-generate");
    expect(html).toContain("Remove");
  });
});

describe("CaseHeroImage validators", () => {
  it("validates image file types and max size", () => {
    expect(validateCaseImageFile({ type: "image/jpeg", size: 500_000, name: "horse.jpg" })).toBeNull();
    expect(validateCaseImageFile({ type: "", size: 500_000, name: "horse.webp" })).toBeNull();
    expect(validateCaseImageFile({ type: "application/pdf", size: 500_000, name: "case.pdf" })).toMatch(/image file/i);
    expect(validateCaseImageFile({ type: "image/png", size: 12 * 1024 * 1024, name: "huge.png" })).toMatch(/10 MB/i);
  });

  it("normalizes and validates hero image URLs", () => {
    expect(normalizeHeroImageUrlInput("  https://cdn.example.com/horse.png  ")).toEqual({
      valid: true,
      url: "https://cdn.example.com/horse.png",
    });
    expect(normalizeHeroImageUrlInput("/images/horse.png")).toEqual({
      valid: true,
      url: "/images/horse.png",
    });
    expect(normalizeHeroImageUrlInput("")).toEqual({ valid: true, url: "" });
    expect(normalizeHeroImageUrlInput("javascript:alert(1)").valid).toBe(false);
    expect(normalizeHeroImageUrlInput("not a url").valid).toBe(false);
  });
});
