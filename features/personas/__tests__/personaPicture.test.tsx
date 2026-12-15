// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PersonaPicture } from "../components/PersonaPicture";
import { PersonaLibrarySection } from "../components/PersonaLibrarySection";

const { upload, getPublicUrl } = vi.hoisted(() => ({ upload: vi.fn(), getPublicUrl: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ upload, getPublicUrl }) } } }));
vi.mock("@/lib/auth-headers", () => ({ getAccessToken: async () => null }));

const portrait = "https://example.org/portrait.png";
const request = vi.fn();
let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockResolvedValue({ ok: true, json: async () => ({}) }));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:preview");
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["pixels"], { type: "image/png" })));
  upload.mockResolvedValue({ data: { path: "portraits/new.png" } });
  getPublicUrl.mockReturnValue({ data: { publicUrl: portrait } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

function choose(type = "image/jpeg") {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["original"], "private.jpg", { type })] });
  act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  const preview = document.querySelector('img[alt="Portrait preview"]');
  if (preview) {
    Object.defineProperties(preview, { naturalWidth: { value: 1600 }, naturalHeight: { value: 1200 } });
    act(() => { preview.dispatchEvent(new Event("load")); });
  }
}

it("previews locally, cancels safely and keeps the previous picture when storage fails", async () => {
  const onChange = vi.fn();
  act(() => root.render(<PersonaPicture name="Manager" url={portrait} onChange={onChange} />));
  expect(container.textContent).toContain("Change picture");
  choose("image/svg+xml");
  expect(container.textContent).toContain("JPG");
  choose();
  await click("Cancel");
  expect(upload).not.toHaveBeenCalled();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  upload.mockResolvedValueOnce({ error: new Error("upload refused") });
  choose();
  await click("Use picture");
  expect(document.body.textContent).toContain("upload failed");
  expect(onChange).not.toHaveBeenCalled();
  expect(container.querySelector("img")?.src).toBe(portrait);
});

it("adds a picture to a saved yard manager without changing the voice or instructions", async () => {
  const row = {
    id: "existing", role_key: "producer-manager", display_name: "Manager", status: "pending",
    image_url: null, behavior_prompt: "Speak as yard manager.", prompt: null, generated_by: "manual",
    metadata: { personaClass: "producer", isCustomPersona: true, voiceId: "alice", sex: "female" },
  };
  act(() => root.render(<PersonaLibrarySection personas={[row]} loading={false} onRefresh={vi.fn()} onNotice={vi.fn()} />));
  await click("Edit");
  expect(document.body.textContent).toContain("Add picture");
  choose();
  await click("Use picture");
  expect(upload).toHaveBeenCalledWith(expect.stringMatching(/^portraits\/[a-f0-9-]+\.png$/), expect.any(Blob), {
    contentType: "image/png", upsert: false,
  });
  expect(document.querySelector('img[alt="Manager"]')?.getAttribute("src")).toBe(portrait);
  expect(request).not.toHaveBeenCalled();
  await click("Save Changes");
  const [endpoint, init] = request.mock.calls[0];
  expect(endpoint).toBe("/api/global-personas");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toMatchObject({
    id: row.id, image_url: portrait, display_name: row.display_name, behavior_prompt: row.behavior_prompt, metadata: row.metadata,
  });
});
