import { initialDashboard } from "../../document/documentSeeds";
import { runMockAnalyticsQuery } from "../../../../shared/mock/analytics";

/** Synthetic evidence for export tests; never written to an account. */
export function statisticalExportFixture() {
  const dashboard = structuredClone(initialDashboard);
  dashboard.title = "Statistical export validation";
  const slide = dashboard.pages[0];
  const tile = slide.tiles[0];
  tile.title = "Audience comparisons";
  tile.layout = { x: 30, y: 80, width: 580, height: 500, zIndex: 1 };
  tile.result = runMockAnalyticsQuery({ dataset: "ecofocus_2025", question: "Q_PACKAGING_TRUST", breakBy: "GENERATION",
    filters: [], weight: "weightvar", metric: "column_percent", chartType: "table", confidenceLevel: 0.95 });
  tile.query = tile.result.query;
  tile.visualization = "table";
  tile.appearance.showAnnotations = false;
  tile.appearance.axisLabelOverrides = { trust_a_lot: "=Research summary" };
  const first = tile.result.table[0];
  first.presentation = { rowKind: "topbox", emphasis: "summary" };
  first.values.gen_z = 0;
  first.bases.gen_z = 42.125;
  tile.result.statistics.significanceExecutionReport = {
    method: "column_comparison", status: "executed", inputAccepted: true, reasonCodes: [], unmetPrerequisites: [], result: {
      method: "column_comparison", comparisonScope: { basis: "breakout", rowIds: [first.optionId], columnIds: tile.result.columns.map(column => column.id) },
      outcomes: [
    { rowId: first.optionId, columnId: "gen_z", comparedColumnId: "millennial", status: "tested", reasonCodes: [], statistics: { pValue: 0.00123456789, confidence: 0.95, direction: "up" } },
    { rowId: first.optionId, columnId: "gen_z", comparedColumnId: "gen_x", status: "tested", reasonCodes: [], statistics: { pValue: 0, confidence: 0.95, direction: "down" } },
    { rowId: first.optionId, columnId: "gen_z", comparedColumnId: "boomer_plus", status: "tested", reasonCodes: [], statistics: { pValue: 0.42, confidence: 0.95, direction: null } },
    { rowId: tile.result.table[1].optionId, columnId: "gen_z", comparedColumnId: "millennial", status: "not_tested", reasonCodes: ["insufficient_base"], statistics: { pValue: null, confidence: null, direction: null } },
    { rowId: "removed-answer", columnId: "gen_z", comparedColumnId: "millennial", status: "deferred", reasonCodes: ["future_method"], statistics: { pValue: null, confidence: null, direction: null } },
      ],
      summary: { testedComparisons: 3, significantComparisons: 2, notTestedComparisons: 1, deferredComparisons: 1 }
    }
  };
  tile.result.statistics.significance.details = [{ rowId: first.optionId, columnId: "gen_x", direction: "up", confidence: 0.95, status: "placeholder", reasonCodes: ["mock_provider_placeholder"] }];
  tile.result.annotations = [{ rowId: first.optionId, columnId: "gen_x", direction: "down", confidence: 0.95 }];
  const wave = structuredClone(tile);
  wave.id = "wave-export"; wave.title = "Wave comparisons";
  wave.layout = { x: 650, y: 80, width: 580, height: 500, zIndex: 2 };
  wave.result.annotations = [];
  wave.result.statistics.significance.details = [];
  wave.result.statistics.significanceMethod = "wave_comparison";
  wave.result.statistics.significance.method = "wave_comparison";
  wave.result.statistics.significance.comparisonBasis = "wave";
  wave.result.statistics.significanceExecutionInput = {
    method: "wave_comparison", confidenceLevel: 0.95, metric: { id: "column_percent", valueFormat: "percent" },
    comparisonScope: { basis: "wave", rowIds: [first.optionId], waveIds: ["ecofocus_2025", "ecofocus_2024"], primaryDatasetId: "ecofocus_2025", comparisonDatasetIds: ["ecofocus_2024"] },
    waves: [{ id: "ecofocus_2025", label: "Current study" }, { id: "ecofocus_2024", label: "Previous study" }], rows: [],
  };
  wave.result.statistics.significanceExecutionReport = {
    method: "wave_comparison", status: "executed", inputAccepted: true, reasonCodes: [], unmetPrerequisites: [], result: {
      method: "wave_comparison", comparisonScope: wave.result.statistics.significanceExecutionInput.comparisonScope,
      outcomes: [{ rowId: first.optionId, waveId: "ecofocus_2025", comparedWaveId: "ecofocus_2024", breakoutColumnId: "gen_z", status: "tested", reasonCodes: [], statistics: { pValue: 0.0123456789, confidence: 0.95, direction: "down" } }],
      summary: { testedComparisons: 1, significantComparisons: 1, deferredComparisons: 0 },
    },
  };
  slide.tiles = [tile, wave];
  slide.elements = [];
  dashboard.pages = [slide];
  return dashboard;
}
