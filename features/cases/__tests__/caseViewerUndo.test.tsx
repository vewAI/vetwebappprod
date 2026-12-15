// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import axios from "axios";
import CaseViewerClient from "@/app/case-viewer/CaseViewerClient";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("id=sample") }));
vi.mock("axios", () => ({ default: { get: vi.fn(), put: vi.fn() } }));
vi.mock("@/features/auth/services/authService", () => ({
  useAuth: () => ({ isAdmin: true, session: { access_token: "test" } }),
}));
vi.mock("@/features/stages/services/stageService", () => ({ getActiveStagesForCase: async () => [] }));
vi.mock("@/features/case-selection/components/case-library", () => ({ CaseLibrary: () => null }));
vi.mock("@/features/cases/components/CaseHeroImage", () => ({ CaseHeroImage: () => null }));
vi.mock("@/features/cases/components/avatar-selector", () => ({ AvatarSelector: () => null }));
vi.mock("@/features/cases/components/case-media-editor", () => ({ CaseMediaEditor: () => null }));
vi.mock("@/features/personas/components/CasePersonaSelector", () => ({
  CasePersonaSelector: () => null,
  BASE_CASE_PERSONA_ROLES: ["owner", "veterinary-nurse", "veterinarian", "lab-technician"],
  createDefaultCustomPersonaConfig: () => ({}),
}));

const sample = {
  id: "sample",
  title: "Example",
  species: "equine",
  media: [{ id: "img", type: "image", url: "https://example.org/scan.jpg", trigger: "auto" }],
  settings: {
    selected_persona_roles: ["owner", "veterinary-nurse"],
    structured_findings: [
      { id: "pcr", title: "PCR", content: "First result" },
      { id: "scan", title: "Scan", content: "Second result" },
    ],
  },
};

let root: Root;
let container: HTMLElement;
function button(label: string) {
  const match = Array.from(container.querySelectorAll("button"))
    .find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  if (!match) throw new Error(`Button missing: ${label}`);
  return match;
}
function click(label: string) {
  act(() => button(label).click());
}
function linkImage() {
  const picker = container.querySelector<HTMLSelectElement>('select[aria-label="Link media to Scan"]')!;
  act(() => {
    picker.value = "img";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(axios.get).mockImplementation(async url => ({
    data: url === "/api/cases" ? sample : url === "/api/personas/nurse" ? { nurse: { displayName: "Nurse" } } : {},
  }));
  vi.mocked(axios.put).mockResolvedValue({ data: { data: sample } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<CaseViewerClient />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("recovers a test removed directly from the locked view and clears the stack on cancel", async () => {
  click("Remove test PCR");
  expect(container.querySelector('[aria-label="Remove test PCR"]')).toBeNull();
  click("Undo last change");
  expect(button("Remove test PCR")).toBeTruthy();
  expect(button("Undo last change").disabled).toBe(true);
  click("Remove test Scan");
  await act(async () => button("Cancel").click());
  click("Edit");
  expect(button("Remove test Scan")).toBeTruthy();
  expect(button("Undo last change").disabled).toBe(true);
  expect(axios.put).not.toHaveBeenCalled();
});

it("undoes deletion of text independently of a subsequent test removal", () => {
  click("Edit");
  const title = container.querySelector<HTMLInputElement>('input[name="title"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(title, "");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  click("Remove test PCR");
  click("Undo last change");
  expect(title.value).toBe("");
  expect(button("Remove test PCR")).toBeTruthy();
  click("Undo last change");
  expect(title.value).toBe("Example");
  expect(button("Undo last change").disabled).toBe(true);
});

it("restores a removed test with its image, preserving previous edits through save", async () => {
  click("Edit");
  click("Remove test PCR");
  linkImage();
  click("Remove test Scan");
  click("Undo last change");
  expect(button("Unlink")).toBeTruthy();
  expect(container.querySelector('[aria-label="Remove test PCR"]')).toBeNull();
  await act(async () => button("Save changes").click());
  expect(axios.put).toHaveBeenCalledWith("/api/cases", expect.objectContaining({
    _structuredFindings: [expect.objectContaining({ title: "Scan", content: "Second result", mediaIds: ["img"] })],
    media: [expect.objectContaining({ id: "img", trigger: "result" })],
  }), expect.anything());
  click("Edit");
  expect(button("Undo last change").disabled).toBe(true);
});

it("undoes a media link and library trigger in one click and restores the original dirty flags", async () => {
  click("Edit");
  linkImage();
  expect(button("Unlink")).toBeTruthy();
  click("Undo last change");
  expect(button("Undo last change").disabled).toBe(true);
  expect(container.textContent).not.toContain("Unlink");
  await act(async () => button("Save changes").click());
  const payload = vi.mocked(axios.put).mock.calls[0][1];
  expect(payload).toMatchObject({ media: [expect.objectContaining({ trigger: "auto" })] });
  expect(payload).not.toHaveProperty("_structuredFindings");
});
