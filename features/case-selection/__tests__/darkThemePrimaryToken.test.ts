import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("dark-mode primary brand token for case titles", () => {
  it("uses light VEWAI green (#10b981 / brand-400) for --primary inside .dark instead of the light-mode dark green", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");
    const darkBlockMatch = css.match(/\.dark\s*\{[\s\S]*?\n\}/);
    expect(darkBlockMatch).toBeTruthy();
    const darkBlock = darkBlockMatch![0];

    expect(darkBlock).toContain("--primary: #10b981;");
    expect(darkBlock).not.toContain("--primary: oklch(0.3707 0.0655 176.69);");
    expect(darkBlock).toContain("--primary-foreground: #022c22;");
  });
});
