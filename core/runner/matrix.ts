/**
 * Ma trận chạy: cell = role × viewport × zoom (DESIGN §4).
 * Mỗi cell = 1 project Playwright (`cellProjectName`) = 1 `test.describe` (`cellTitle`).
 * Tập cell = cell mặc định của dự án ∪ cell của từng case (case ghi đè Viewports/Zooms/Role).
 */
import { resolveViewport } from '../config/presets'
import {
  cellProjectName,
  type MatrixCell,
  type ProjectConfig,
  type TestCase,
  type ViewportKey,
  type ViewportSize
} from '../config/types'

/** Phần của test case mà ma trận cần (TestCase đầy đủ truyền vào cũng được). */
export type CaseMatrixInput = Pick<TestCase, 'role' | 'viewports' | 'zooms'> & Partial<Pick<TestCase, 'id'>>

/** 100 = không zoom. */
export const DEFAULT_ZOOM = 100

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

/** Viewport áp cho case KHÔNG ghi đè: responsive bật → danh sách config, tắt → viewport_default. */
export function configViewportKeys(config: ProjectConfig): ViewportKey[] {
  if (config.responsive.enabled && config.responsive.viewports.length > 0) {
    return unique(config.responsive.viewports.map((k) => String(k).trim()).filter(Boolean))
  }
  return [config.viewport_default]
}

/** Mức zoom áp cho case KHÔNG ghi đè: zoom bật → levels của config, tắt → [100]. */
export function configZoomLevels(config: ProjectConfig): number[] {
  if (config.zoom.enabled && config.zoom.levels.length > 0) {
    return unique(config.zoom.levels)
  }
  return [DEFAULT_ZOOM]
}

function checkZoom(zoom: number, caseId?: string): number {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    const where = caseId ? `Test case ${caseId}: ` : ''
    throw new Error(`${where}mức zoom "${zoom}" không hợp lệ — phải là số > 0 (vd 50, 100, 150).`)
  }
  return zoom
}

/** Tạo 1 cell; kích thước lấy từ map `viewports`, chưa có thì tính từ preset/custom/"WxH". */
export function makeCell(
  config: ProjectConfig,
  viewports: Record<ViewportKey, ViewportSize>,
  role: string,
  viewportKey: ViewportKey,
  zoom: number
): MatrixCell {
  const key = String(viewportKey).trim()
  const viewport = viewports[key] ?? resolveViewport(key, config.responsive.custom)
  return { role: role || '', viewportKey: key, viewport: { ...viewport }, zoom: checkZoom(zoom) }
}

/** Cell mặc định của dự án: không đăng nhập, viewport_default, zoom 100 — nơi spec TS (specs-ts/) chạy. */
export function defaultCell(config: ProjectConfig, viewports: Record<ViewportKey, ViewportSize>): MatrixCell {
  return makeCell(config, viewports, '', config.viewport_default, DEFAULT_ZOOM)
}

/**
 * Các cell mà 1 case áp dụng. Rỗng khi case dùng role không chạy được
 * (thiếu biến env → role bị loại; keyword.spec nên skip case kèm lý do).
 */
export function cellsForCase(
  config: ProjectConfig,
  viewports: Record<ViewportKey, ViewportSize>,
  testCase: CaseMatrixInput,
  availableRoles: readonly string[]
): MatrixCell[] {
  const role = (testCase.role || '').trim()
  if (role && !availableRoles.includes(role)) return []

  const keys =
    testCase.viewports && testCase.viewports.length > 0
      ? unique(testCase.viewports.map((k) => String(k).trim()).filter(Boolean))
      : configViewportKeys(config)
  const zooms =
    testCase.zooms && testCase.zooms.length > 0
      ? unique(testCase.zooms.map((z) => checkZoom(Number(z), testCase.id)))
      : configZoomLevels(config)

  const cells: MatrixCell[] = []
  for (const key of keys) {
    for (const zoom of zooms) {
      cells.push(makeCell(config, viewports, role, key, zoom))
    }
  }
  return cells
}

/** Sắp xếp role → viewport → zoom: guest trước rồi theo thứ tự khai trong config.yaml. */
export function sortCells(cells: readonly MatrixCell[], config: ProjectConfig): MatrixCell[] {
  const roleOrder = ['', ...Object.keys(config.roles)]
  const viewportOrder = unique([config.viewport_default, ...config.responsive.viewports])

  const roleRank = (role: string) => {
    const i = roleOrder.indexOf(role)
    return i === -1 ? roleOrder.length : i
  }
  const viewportRank = (key: string) => {
    const i = viewportOrder.indexOf(key)
    return i === -1 ? viewportOrder.length : i
  }

  return [...cells].sort((a, b) => {
    const r = roleRank(a.role) - roleRank(b.role)
    if (r !== 0) return r
    if (a.role !== b.role) return a.role.localeCompare(b.role)
    const v = viewportRank(a.viewportKey) - viewportRank(b.viewportKey)
    if (v !== 0) return v
    if (a.viewportKey !== b.viewportKey) {
      // Viewport ngoài config: rộng trước, hẹp sau
      return b.viewport.width - a.viewport.width || a.viewportKey.localeCompare(b.viewportKey)
    }
    return a.zoom - b.zoom
  })
}

/**
 * Tập cell thực chạy = cell mặc định ∪ cell của mọi case, đã bỏ trùng (theo tên project)
 * và sắp xếp role → viewport → zoom.
 */
export function buildCells(
  config: ProjectConfig,
  viewports: Record<ViewportKey, ViewportSize>,
  cases: readonly CaseMatrixInput[],
  availableRoles: readonly string[]
): MatrixCell[] {
  const byName = new Map<string, MatrixCell>()
  const add = (cell: MatrixCell) => {
    const name = cellProjectName(cell)
    if (!byName.has(name)) byName.set(name, cell)
  }

  add(defaultCell(config, viewports))
  for (const testCase of cases) {
    for (const cell of cellsForCase(config, viewports, testCase, availableRoles)) add(cell)
  }
  return sortCells([...byName.values()], config)
}

/** Danh sách role (≠ '') có trong tập cell, theo thứ tự xuất hiện — dùng cho project `setup`. */
export function rolesInCells(cells: readonly MatrixCell[]): string[] {
  return unique(cells.map((c) => c.role).filter((r) => r !== ''))
}
