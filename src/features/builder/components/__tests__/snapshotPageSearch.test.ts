import { expect, it } from "vitest";
import { findSnapshotPages } from "../SnapshotPageNavigation";

const pages = [{ id: "a", order: 1, title: "Overview" }, { id: "b", order: 2, title: "Résumé trends" },
  { id: "c", order: 12, title: "Wave 2026 comparison" }];

it("finds accented titles, exact page numbers, and empty results without changing snapshot order", () => {
  expect(findSnapshotPages(pages, "  RESUME ")).toEqual([pages[1]]);
  expect(findSnapshotPages(pages, "Page 02")).toEqual([pages[1]]);
  expect(findSnapshotPages(pages, "12")).toEqual([pages[2]]);
  expect(findSnapshotPages(pages, "does not exist")).toEqual([]);
  expect(findSnapshotPages(pages, "  ")).toEqual(pages);
  expect(pages.map(page => page.id)).toEqual(["a", "b", "c"]);
});
