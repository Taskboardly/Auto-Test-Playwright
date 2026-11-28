/**
 * HỢP ĐỒNG kiểu dữ liệu dùng chung cho toàn bộ core.
 * Mọi module (config, runner, keyword, evidence, reporter, cli, export) import từ đây.
 * Đổi kiểu ở đây = đổi thiết kế (docs/DESIGN.md) — không thêm field "tạm".
 */

export type BrowserName = 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'msedge'

export type ViewportSize = { width: number; height: number }

/** Preset viewport có sẵn; project có thể thêm `responsive.custom`. Key = tên dùng trong config/test case. */
export type ViewportKey = string

export type CaptureMode = 'every_step' | 'on_fail'
export type VideoMode = 'off' | 'on' | 'retain-on-failure'
export type TraceMode = 'off' | 'on' | 'retain-on-failure'
export type EvidenceLang = 'vi' | 'en' | 'ja'
export type RunIdMode = 'datetime' | 'ticket'

export type ProjectConfig = {
  name: string
  display_name: string
  browser: BrowserName
  locale: string
  timezone: string
  timeouts: { test: number; expect: number; action: number; navigation: number }
  retries: { local: number; ci: number }
  workers: number
  viewport_default: ViewportKey
  responsive: { enabled: boolean; viewports: ViewportKey[]; custom: Record<string, ViewportSize> }
  zoom: { enabled: boolean; levels: number[] }
  evidence: {
    capture: CaptureMode
    full_page_on_fail: boolean
    language: EvidenceLang
    scale: number
    video: VideoMode
    slow_mo: number | null
    trace: TraceMode
    request_log: boolean
    cursor: boolean
  }
  run_id: { mode: RunIdMode; ticket_pattern: string; ticket_format: string }
  http_auth: { user_env: string; password_env: string }
  roles: Record<string, RoleConfig>
  test_cases: string[]
  elements: string[]
  data: string[]
}

export type RoleConfig = {
  login: {
    url: string
    steps: Step[]
    success: { url_contains?: string; visible?: string }
    failure_hint?: string
  }
  required_env: string[]
}

/** ProjectConfig sau khi resolve env file + preset: cái mà worker nhận qua E2E_CONFIG_JSON. */
export type ResolvedProject = {
  config: ProjectConfig
  /** Đường dẫn tuyệt đối tới projects/<name>. */
  root: string
  envFile: string | null
  baseUrl: string
  /** Map key → kích thước, đã gộp preset + custom. */
  viewports: Record<ViewportKey, ViewportSize>
  /** Tập cell thực chạy (config ∪ ghi đè từng case), đã loại role thiếu env. */
  cells: MatrixCell[]
  /** Role bị loại vì thiếu biến env (để CLI/console cảnh báo). */
  droppedRoles: { role: string; missing: string[] }[]
}

export type MatrixCell = {
  /** '' khi không đăng nhập. */
  role: string
  viewportKey: ViewportKey
  viewport: ViewportSize
  /** 100 = không zoom. */
  zoom: number
}

/** Tên project Playwright của cell: `admin@desktop-1920x1080@z150`; role rỗng → `guest`. */
export function cellProjectName(cell: MatrixCell): string {
  return `${cell.role || 'guest'}@${cell.viewportKey}@z${cell.zoom}`
}

/** Tiêu đề describe của cell — project.grep khớp chuỗi này (escape regex khi dùng). */
export function cellTitle(cell: MatrixCell): string {
  const base = `Viewport ${cell.viewportKey} ${cell.viewport.width}×${cell.viewport.height} · Zoom ${cell.zoom}%`
  return cell.role ? `${base} · Role ${cell.role}` : base
}

/** Metadata gắn vào project Playwright (đọc lại bằng testInfo.project.metadata). */
export type CellMetadata = MatrixCell & { projectName: string; e2eProject: string }

// ---------------------------------------------------------------- test case

export type TestCase = {
  id: string
  screen: string
  name: string
  expected: string
  /** '' = không đăng nhập. */
  role: string
  /** Ghi đè viewport cho case; rỗng = theo config project. */
  viewports: ViewportKey[]
  /** Ghi đè zoom cho case; rỗng = theo config project. */
  zooms: number[]
  tags: string[]
  /** Có chữ → test.skip(true, skipReason). */
  skipReason: string
  steps: Step[]
  /** File nguồn + dòng/sheet để báo lỗi dễ hiểu. */
  source: { file: string; location: string }
}

export type Step = {
  /** Số thứ tự trong sheet (1-based). */
  no: number
  keyword: string
  target: string
  value: string
  /** Caption có dấu hiện trên ảnh/video. */
  description: string
  /** undefined = theo evidence.capture của project. */
  capture?: boolean
  source?: { file: string; location: string }
}

/** Tên test Playwright sinh từ case — đúng format report tách 3 phần. */
export function testTitle(testCase: Pick<TestCase, 'id' | 'screen' | 'name'>): string {
  return testCase.screen
    ? `${testCase.id} | ${testCase.screen} — ${testCase.name}`
    : `${testCase.id} | ${testCase.name}`
}

export type TestCaseFile = {
  file: string
  cases: TestCase[]
}

// ---------------------------------------------------------------- elements

/** Một mục trong từ điển phần tử. Chuỗi thuần = css. */
export type ElementDef =
  | string
  | {
      css?: string
      xpath?: string
      text?: string
      role?: string
      name?: string
      label?: string
      placeholder?: string
      testid?: string
      /** Locator con: giới hạn trong phần tử cha (tên mục khác cùng màn). */
      within?: string
      /** Lấy phần tử thứ n (0-based) khi khớp nhiều. */
      nth?: number
    }

/** { <màn>: { <phần tử>: ElementDef } } gộp từ mọi file elements/*.yaml. */
export type ElementDictionary = Record<string, Record<string, ElementDef>>

// ---------------------------------------------------------------- kết quả 1 step (ghi steps.log)

export type StepResult = {
  no: number
  keyword: string
  target: string
  status: 'pass' | 'fail' | 'skip'
  durationMs: number
  message?: string
  /** Mô tả bước (cột Mô tả hoặc tự sinh) — ghi vào steps.log để export docx làm caption ảnh. */
  description?: string
}
