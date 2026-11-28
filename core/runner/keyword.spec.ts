/**
 * Spec DUY NHẤT của bộ keyword-driven: đọc test case của project (Excel/YAML/CSV)
 * rồi sinh test() cho từng case × từng cell (role × viewport × zoom).
 *
 * Mỗi cell = 1 `test.describe(cellTitle(cell))`; project Playwright của cell có
 * `grep: ^<cellTitle>` nên chỉ chạy đúng case của mình (DESIGN §4).
 * Tester không sửa file này — chỉ sửa file test case + elements/*.yaml.
 */
import { test } from '../fixtures/base.fixture'
import { cellProjectName, cellTitle, testTitle } from '../config/types'
import type { MatrixCell, TestCase } from '../config/types'
import { readResolvedFromEnv } from '../config/load-project'
import { expectedResult, sourceAnnotation } from '../report/case-report'
import { flattenCases, loadData, loadElements, loadTestCasesSync } from '../keyword/loaders'
import { createStepContext, runSteps } from '../keyword/executor'
import { defaultCell } from './matrix'

// ResolvedProject do playwright.config.ts (build-config) đặt vào E2E_CONFIG_JSON cho worker.
const resolved = readResolvedFromEnv()
const { config } = resolved
const files = loadTestCasesSync({ root: resolved.root, config })
const dict = loadElements({ root: resolved.root, config })
const data = loadData({ root: resolved.root, config })
const cases = flattenCases(files)
const UNSKIP = new Set(
  (process.env.E2E_UNSKIP ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
)

// Viewport/zoom mặc định của project khi case không ghi đè.
const defaultViewports = config.responsive.enabled ? config.responsive.viewports : [config.viewport_default]
const defaultZooms = config.zoom.enabled ? config.zoom.levels : [100]

/** Case chạy ở cell này khi role khớp và viewport/zoom nằm trong danh sách (của case hoặc mặc định). */
function appliesTo(testCase: TestCase, cell: MatrixCell): boolean {
  if ((testCase.role || '') !== (cell.role || '')) {
    return false
  }
  const viewports = testCase.viewports.length ? testCase.viewports : defaultViewports
  const zooms = testCase.zooms.length ? testCase.zooms : defaultZooms
  return viewports.includes(cell.viewportKey) && zooms.includes(cell.zoom)
}

// Role thiếu biến env → bị loại khỏi ma trận (build-config đã cảnh báo). Case dùng role đó vẫn
// phải xuất hiện trong summary.md / results.csv / report ở bảng SKIP kèm lý do, nên sinh test.skip
// trong describe của cell mặc định (project cell mặc định grep khớp describe này).
const droppedByRole = new Map(resolved.droppedRoles.map((d) => [d.role, d.missing]))
const droppedCases = cases.filter((testCase) => droppedByRole.has((testCase.role || '').trim()))
const home = defaultCell(config, resolved.viewports)
const homeName = cellProjectName(home)
const skipHostCell =
  resolved.cells.find((c) => cellProjectName(c) === homeName) ?? resolved.cells.find((c) => !c.role) ?? resolved.cells[0]

for (const cell of resolved.cells) {
  const cellCases = cases.filter((testCase) => appliesTo(testCase, cell))
  const skippedHere = skipHostCell && cellProjectName(skipHostCell) === cellProjectName(cell) ? droppedCases : []
  if (!cellCases.length && !skippedHere.length) {
    continue
  }
  // Tiêu đề describe PHẢI đúng cellTitle(cell) để project.grep khớp.
  test.describe(cellTitle(cell), () => {
    for (const testCase of cellCases) {
      // annotation `source` = file test case + vị trí → cột "File test" trong report/csv (không phải keyword.spec.ts).
      test(testTitle(testCase), { annotation: sourceAnnotation(testCase.source) }, async ({ page, context }, testInfo) => {
        // Cột "Kỳ vọng" hiện ở cột KỲ VỌNG (THEO SPEC) trong report.
        expectedResult(testInfo, testCase.expected)
        // E2E_UNSKIP=ID1,ID2: chạy lại case đang có `skip:` để kiểm tra lý do bỏ qua còn đúng không.
        if (testCase.skipReason && !UNSKIP.has(testCase.id)) {
          test.skip(true, testCase.skipReason)
        }
        const ctx = createStepContext({ page, context, testInfo, resolved, dict, data, caseId: testCase.id })
        await runSteps(ctx, testCase.steps)
      })
    }
    for (const testCase of skippedHere) {
      const role = (testCase.role || '').trim()
      const missing = droppedByRole.get(role) ?? []
      test(testTitle(testCase), { annotation: sourceAnnotation(testCase.source) }, async ({}, testInfo) => {
        expectedResult(testInfo, testCase.expected)
        test.skip(true, `Role "${role}" thiếu biến env ${missing.join(', ')} — chưa chạy (điền vào env file rồi chạy lại)`)
      })
    }
  })
}
