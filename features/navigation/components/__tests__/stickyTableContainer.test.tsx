// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeStickyHeaderOffset,
  StickyTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/features/navigation/components/table";

const mountedCleanups: Array<() => void> = [];

function mountNode(element: React.ReactElement) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  const unmount = () => {
    act(() => {
      root.unmount();
    });
    container.remove();
  };
  mountedCleanups.push(unmount);
  return { container, unmount };
}

afterEach(() => {
  while (mountedCleanups.length > 0) {
    mountedCleanups.pop()?.();
  }
  document.documentElement.style.removeProperty("--app-header-height");
  vi.restoreAllMocks();
});

describe("computeStickyHeaderOffset", () => {
  it("returns 0 while table top is below the viewport header and pins cleanly when scrolled down", () => {
    // At rest (table starts at y=280, app header is 77px tall)
    expect(
      computeStickyHeaderOffset({
        tableTop: 280,
        tableHeight: 1600,
        theadHeight: 44,
        viewportTopOffset: 77,
      }),
    ).toBe(0);

    // Scrolled down so table top is at -223px -> header should translate +300px to stay at y=77px
    expect(
      computeStickyHeaderOffset({
        tableTop: -223,
        tableHeight: 1600,
        theadHeight: 44,
        viewportTopOffset: 77,
      }),
    ).toBe(300);

    // Clamps cleanly at the bottom row of the table (1600 - 44 = 1556)
    expect(
      computeStickyHeaderOffset({
        tableTop: -2000,
        tableHeight: 1600,
        theadHeight: 44,
        viewportTopOffset: 77,
      }),
    ).toBe(1556);
  });
});

describe("StickyTableContainer", () => {
  it("uses native overflow-x-clip sticky mode (never overflow-hidden) when table fits horizontally and toggles data-stuck on scroll", () => {
    document.documentElement.style.setProperty("--app-header-height", "77px");
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });

    const { container } = mountNode(
      <StickyTableContainer ariaLabel="Clinical Cases" minWidthClassName="min-w-[720px]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell isHeader>Case</TableCell>
              <TableCell isHeader>Species</TableCell>
              <TableCell isHeader>Discipline</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Peggy</TableCell>
              <TableCell>Equine</TableCell>
              <TableCell>Internal Medicine</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </StickyTableContainer>,
    );

    const card = container.querySelector<HTMLElement>('[data-sticky-table-container="true"]')!;
    const table = container.querySelector<HTMLTableElement>('table[data-sticky-table="true"]')!;
    const thead = container.querySelector<HTMLTableSectionElement>('thead[data-sticky-table-header="true"]')!;

    expect(card.dataset.stickyMode).toBe("native");
    expect(card.className).toContain("overflow-x-clip");
    expect(card.className).not.toContain("overflow-hidden");

    // Simulate scrolling down past the table top
    let mockTop = -140;
    vi.spyOn(table, "getBoundingClientRect").mockImplementation(
      () => ({ top: mockTop, height: 1200, bottom: mockTop + 1200, left: 0, right: 900, width: 900, x: 0, y: mockTop, toJSON: () => ({}) }),
    );
    vi.spyOn(thead, "getBoundingClientRect").mockImplementation(
      () => ({ top: mockTop, height: 44, bottom: mockTop + 44, left: 0, right: 900, width: 900, x: 0, y: mockTop, toJSON: () => ({}) }),
    );

    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(thead.dataset.stuck).toBe("true");

    // Scroll back up to the top of the page -> unsticks cleanly
    mockTop = 260;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(thead.dataset.stuck).toBe("false");
    expect(rafSpy).toHaveBeenCalled();
  });

  it("switches to accessible horizontal scroll + viewport-pinned header transforms when wide table overflows horizontally", () => {
    document.documentElement.style.setProperty("--app-header-height", "77px");
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });

    const { container } = mountNode(
      <StickyTableContainer ariaLabel="Review and Edit Cases" minWidthClassName="min-w-[1300px]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell isHeader>Case</TableCell>
              <TableCell isHeader>Species</TableCell>
              <TableCell isHeader>Discipline</TableCell>
              <TableCell isHeader>Published</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Peggy</TableCell>
              <TableCell>Equine</TableCell>
              <TableCell>Internal Medicine</TableCell>
              <TableCell>Yes</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </StickyTableContainer>,
    );

    const card = container.querySelector<HTMLElement>('[data-sticky-table-container="true"]')!;
    const table = container.querySelector<HTMLTableElement>('table[data-sticky-table="true"]')!;
    const thead = container.querySelector<HTMLTableSectionElement>('thead[data-sticky-table-header="true"]')!;

    // Simulate a 1300px-wide table inside a 1000px-wide laptop container
    Object.defineProperty(card, "clientWidth", { configurable: true, value: 1000 });
    Object.defineProperty(table, "scrollWidth", { configurable: true, value: 1300 });

    let mockTop = -123;
    vi.spyOn(table, "getBoundingClientRect").mockImplementation(
      () => ({ top: mockTop, height: 1400, bottom: mockTop + 1400, left: 0, right: 1300, width: 1300, x: 0, y: mockTop, toJSON: () => ({}) }),
    );
    vi.spyOn(thead, "getBoundingClientRect").mockImplementation(
      () => ({ top: mockTop, height: 44, bottom: mockTop + 44, left: 0, right: 1300, width: 1300, x: 0, y: mockTop, toJSON: () => ({}) }),
    );

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    expect(card.dataset.stickyMode).toBe("transform");
    expect(card.className).toContain("overflow-x-auto");
    expect(card.getAttribute("role")).toBe("region");
    expect(card.getAttribute("tabindex")).toBe("0");

    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });

    const ths = Array.from(thead.querySelectorAll<HTMLTableCellElement>("th"));
    expect(ths.length).toBe(4);
    for (const th of ths) {
      // offset = 77 - (-123) = 200px
      expect(th.style.transform).toBe("translate3d(0, 200px, 0)");
      expect(th.style.zIndex).toBe("30");
    }
    expect(thead.dataset.stuck).toBe("true");

    // Scrolling back up clears transform so the whole page scrolls up cleanly
    mockTop = 240;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    for (const th of ths) {
      expect(th.style.transform).toBe("");
    }
    expect(thead.dataset.stuck).toBe("false");
  });
});
