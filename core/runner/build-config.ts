/**
 * ResolvedProject → PlaywrightTestConfig (DESIGN §4): project `setup` (đăng nhập theo role)
 * + mỗi cell role×viewport×zoom = 1 project. playwright.config.ts gốc chỉ gọi hàm này.
 *
 * Hàm này chạy trong process chính VÀ được nạp lại trong mỗi worker (Playwright require lại
 * config) — mọi thứ đặt vào process.env chỉ tính lần đầu (E2E_RUN_ID…), worker kế thừa.
 */
import fs from 'node:fs'
import path from 'node:path'
import { devices, type PlaywrightTestConfig, type PlaywrightTestProject } from '@playwright/test'
import { ROOT_DIR, isCi } from '../config/load-project'
import {
  cellProjectName,
  cellTitle,
  type BrowserName,
  type CellMetadata,
  type MatrixCell,
  type ProjectConfig,
  type ResolvedProject
} from '../config/types'
import { defaultCell, rolesInCells } from './matrix'

export const SETUP_PROJECT_NAME = 'setup'
/** Spec sinh test từ file test case (agent keyword viết). Đường dẫn tương đối gốc e2e-base. */
export const KEYWORD_SPEC = 'core/runner/keyword.spec.ts'
export const AUTH_SETUP_SPEC = 'core/runner/auth.setup.ts'
const REPORTER_FILE = path.join(ROOT_DIR, 'core', 'reporters', 'case-summary.reporter.ts')
/** Run-id khi mode ticket không tìm thấy mã ticket (hành vi bộ cũ F-02). */
export const DEFAULT_RUN_ID = 'local'
/** slowMo tự bật khi quay video và evidence.slow_mo = null (F-11). */
export const VIDEO_SLOW_MO = 400
/** Biến env chứa được ~32k ký tự trên Windows — dài hơn thì ghi ra file. */
const MAX_ENV_JSON_LENGTH = 30_000

// ---------------------------------------------------------------- đường dẫn

/** state/<project>/<role>.json — session đăng nhập của role. */
export function stateFilePath(project: string, role: string): string {
  return path.join(ROOT_DIR, 'state', project, `${role}.json`)
}

/** Tạo storage state rỗng nếu chưa có để Playwright mở được context (F-12). */
export function ensureStateFiles(resolved: ResolvedProject): string[] {
  const files: string[] = []
  for (const role of rolesInCells(resolved.cells)) {
    const file = stateFilePath(resolved.config.name, role)
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }))
    }
    files.push(file)
  }
  return files
}

/** Gốc output của LẦN CHẠY NÀY (E2E_OUTPUT_ROOT, mặc định gốc e2e-base — F-04). */
export function outputRoot(): string {
  return path.resolve(ROOT_DIR, process.env.E2E_OUTPUT_ROOT?.trim() || '.')
}

// ---------------------------------------------------------------- run-id

/** `2026-09-20_14-05-09` theo giờ máy. */
export function formatDateTimeRunId(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`
  )
}

/**
 * Mã ticket đầu tiên tìm thấy trong danh sách chuỗi (argv, E2E_TEST_FILE, E2E_TEST_GREP),
 * theo regex + format trong config (`{1}`, `{2}` = nhóm regex; nhóm 1 viết HOA). Không có → ''.
 */
export function ticketRunId(config: ProjectConfig, values: readonly (string | undefined)[]): string {
  const pattern = new RegExp(config.run_id.ticket_pattern, 'i')
  for (const value of values) {
    const match = value?.match(pattern)
    if (!match) continue
    return config.run_id.ticket_format.replace(/\{(\d+)\}/g, (_, index: string) => {
      const group = match[Number(index)] ?? ''
      return Number(index) === 1 ? group.toUpperCase() : group
    })
  }
  return ''
}

/**
 * Run-id của lần chạy: E2E_RUN_ID (người chạy đặt) luôn thắng, `auto=false`.
 * Không có → theo run_id.mode: datetime (giờ máy) | ticket (quét lệnh chạy, không thấy → local); `auto=true`.
 */
export function resolveRunId(config: ProjectConfig, argv: readonly string[] = process.argv.slice(2)): { runId: string; auto: boolean } {
  const explicit = process.env.E2E_RUN_ID?.trim()
  if (explicit) return { runId: explicit, auto: false }
  if (config.run_id.mode === 'ticket') {
    const ticket = ticketRunId(config, [...argv, process.env.E2E_TEST_FILE, process.env.E2E_TEST_GREP])
    return { runId: ticket || DEFAULT_RUN_ID, auto: true }
  }
  return { runId: formatDateTimeRunId(), auto: true }
}

// ---------------------------------------------------------------- helper

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Regex `grep` của cell: khớp đúng cellTitle trong chuỗi grep của Playwright
 * (`" <project> <file> <describe…> <test>"` — nên KHÔNG neo `^`), và không khớp nhầm
 * cell cùng viewport/zoom nhưng có thêm ` · Role …` phía sau.
 */
export function cellGrep(cell: MatrixCell): RegExp {
  return new RegExp(`(^|\\s)${escapeRegExp(cellTitle(cell))}(?= |$)(?! · Role )`)
}

/** Spec TypeScript của dự án (projects/<p>/specs-ts/**) — chạy trên cell mặc định. */
export function specsTsGrep(project: string): RegExp {
  return new RegExp(`(^|\\s)projects[\\\\/]${escapeRegExp(project)}[\\\\/]specs-ts[\\\\/]`)
}

/** slowMo thực dùng: evidence.slow_mo là số → ép; null → 400 khi quay video, 0 khi không. */
export function slowMoFor(config: ProjectConfig): number {
  if (typeof config.evidence.slow_mo === 'number') return config.evidence.slow_mo
  return config.evidence.video !== 'off' ? VIDEO_SLOW_MO : 0
}

/** chromium/firefox/webkit = devices tương ứng; chrome/msedge = chromium + channel. */
export function browserUse(browser: BrowserName): PlaywrightTestProject['use'] {
  switch (browser) {
    case 'firefox':
      return { ...devices['Desktop Firefox'] }
    case 'webkit':
      return { ...devices['Desktop Safari'] }
    case 'chrome':
      return { ...devices['Desktop Chrome'], channel: 'chrome' }
    case 'msedge':
      return { ...devices['Desktop Chrome'], channel: 'msedge' }
    default:
      return { ...devices['Desktop Chrome'] }
  }
}

/** Basic auth nginx: chỉ khi có đủ 2 biến (tên biến khai trong http_auth) — F-06. */
export function httpCredentialsFor(config: ProjectConfig): { username: string; password: string } | undefined {
  const username = process.env[config.http_auth.user_env]
  const password = process.env[config.http_auth.password_env]
  return username && password ? { username, password } : undefined
}

/** viewport chia zoom + DPR nhân zoom = cách trình duyệt zoom; ảnh chụp vẫn W×H px (DESIGN §4). */
export function zoomedViewport(cell: MatrixCell, evidenceScale: number): { viewport: { width: number; height: number }; deviceScaleFactor: number } {
  const factor = cell.zoom / 100
  return {
    viewport: {
      width: Math.round(cell.viewport.width / factor),
      height: Math.round(cell.viewport.height / factor)
    },
    deviceScaleFactor: factor * evidenceScale
  }
}

export function cellMetadata(cell: MatrixCell, project: string): CellMetadata {
  return { ...cell, projectName: cellProjectName(cell), e2eProject: project }
}

// ---------------------------------------------------------------- env cho worker

/**
 * Đặt E2E_CONFIG_JSON (JSON, hoặc đường dẫn .generated/<p>/resolved-<run-id>-<pid>.json khi quá dài).
 * Tên file gắn run-id + pid của process chính để 2 terminal chạy CÙNG dự án không ghi đè file của nhau;
 * worker kế thừa E2E_CONFIG_JSON (đã trỏ tới file) nên không ghi lại.
 */
function stampConfigJson(resolved: ResolvedProject): void {
  const json = JSON.stringify(resolved)
  if (json.length <= MAX_ENV_JSON_LENGTH) {
    process.env.E2E_CONFIG_JSON = json
    return
  }
  const inherited = process.env.E2E_CONFIG_JSON?.trim()
  if (inherited && !inherited.startsWith('{') && fs.existsSync(inherited)) {
    return
  }
  const runTag = (process.env.E2E_RUN_ID || 'local').replace(/[^A-Za-z0-9_.-]+/g, '_')
  const file = path.join(ROOT_DIR, '.generated', resolved.config.name, `resolved-${runTag}-${process.pid}.json`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, json)
  process.env.E2E_CONFIG_JSON = file
}

/**
 * Ghi giá trị đã resolve ngược vào process.env để các module lõi đọc env
 * (video.ts, evidence-labels.ts, reporter…) thấy đúng giá trị của config.yaml/CLI.
 */
function stampWorkerEnv(resolved: ResolvedProject): void {
  const { config } = resolved
  const firstTime = !process.env.E2E_CONFIG_JSON

  process.env.E2E_PROJECT = config.name
  if (resolved.envFile && !process.env.E2E_ENV_FILE) process.env.E2E_ENV_FILE = resolved.envFile
  process.env.E2E_BROWSER = config.browser
  process.env.E2E_VIDEO = config.evidence.video
  process.env.E2E_TRACE = config.evidence.trace
  process.env.E2E_SLOW_MO = String(slowMoFor(config))
  process.env.E2E_EVIDENCE_SCALE = String(config.evidence.scale)
  process.env.E2E_EVIDENCE_LANG = config.evidence.language
  process.env.E2E_WORKERS = String(config.workers)

  // Run-id: E2E_RUN_ID shell luôn thắng; tự suy ra thì đánh dấu AUTO (F-03)
  const { runId, auto } = resolveRunId(config)
  if (auto) process.env.E2E_RUN_ID_AUTO = 'true'
  process.env.E2E_RUN_ID = runId

  stampConfigJson(resolved)

  // Cảnh báo role bị loại — chỉ in 1 lần ở process chính (F-17)
  if (firstTime) {
    for (const { role, missing } of resolved.droppedRoles) {
      console.warn(`⚠ Role "${role}" bị bỏ qua vì thiếu biến env: ${missing.join(', ')} — case dùng role này sẽ không chạy.`)
    }
  }
}

// ---------------------------------------------------------------- build

/** ProjectConfig đã resolve → cấu hình Playwright hoàn chỉnh (truyền thẳng vào defineConfig). */
export function buildPlaywrightConfig(resolved: ResolvedProject): PlaywrightTestConfig {
  const { config } = resolved
  const project = config.name
  stampWorkerEnv(resolved)
  ensureStateFiles(resolved)

  const root = outputRoot()
  const ci = isCi()
  const device = browserUse(config.browser)
  const defaultViewport = resolved.viewports[config.viewport_default]
  const httpCredentials = httpCredentialsFor(config)
  const roles = rolesInCells(resolved.cells)
  const keywordAndSpecs = [KEYWORD_SPEC, `projects/${project}/specs-ts/**/*.spec.ts`]

  // Cell "mặc định" nhận thêm spec TS của dự án (DESIGN §4)
  const home = defaultCell(config, resolved.viewports)
  const homeName = cellProjectName(home)
  const specsHost =
    resolved.cells.find((c) => cellProjectName(c) === homeName) ??
    resolved.cells.find((c) => !c.role) ??
    resolved.cells[0]

  const projects: PlaywrightTestProject[] = []

  if (roles.length > 0) {
    projects.push({
      name: SETUP_PROJECT_NAME,
      testMatch: AUTH_SETUP_SPEC,
      use: { ...device, baseURL: resolved.baseUrl, viewport: { ...defaultViewport } }
    })
  }

  for (const cell of resolved.cells) {
    const name = cellProjectName(cell)
    const grep: RegExp[] = [cellGrep(cell)]
    if (specsHost && cellProjectName(specsHost) === name) grep.push(specsTsGrep(project))
    projects.push({
      name,
      testMatch: keywordAndSpecs,
      grep,
      metadata: cellMetadata(cell, project),
      dependencies: cell.role ? [SETUP_PROJECT_NAME] : undefined,
      use: {
        ...device,
        ...zoomedViewport(cell, config.evidence.scale),
        storageState: cell.role ? stateFilePath(project, cell.role) : undefined
      }
    })
  }

  return {
    testDir: ROOT_DIR,
    testMatch: [AUTH_SETUP_SPEC, ...keywordAndSpecs],
    // Bỏ qua thư mục output (evidence/, playwright-report*/…) theo .gitignore khi quét file test
    respectGitIgnore: true,
    // workers = 1: chạy tuần tự như cũ (F-08). workers > 1: cho phép các case TRONG CÙNG một cell chạy song song
    // (mọi case của 1 cell nằm chung 1 describe trong keyword.spec.ts nên nếu không bật fullyParallel thì
    // Playwright chỉ chia worker theo cell/project, tăng workers gần như không nhanh hơn).
    fullyParallel: config.workers > 1,
    workers: config.workers,
    timeout: config.timeouts.test,
    expect: { timeout: config.timeouts.expect },
    forbidOnly: ci,
    retries: ci ? config.retries.ci : config.retries.local,
    reporter: [
      ['list'],
      ['html', { open: 'never', outputFolder: path.join(root, 'playwright-report') }],
      // E2E_BLOB_DIR=<thư mục>: ghi thêm blob report để gộp nhiều lượt chạy thành 1 report HTML
      // (`npx playwright merge-reports --reporter html <thư mục chứa các file .zip>`).
      ...(process.env.E2E_BLOB_DIR ? [['blob', { outputDir: process.env.E2E_BLOB_DIR }] as [string, object]] : []),
      [REPORTER_FILE]
    ],
    outputDir: path.join(root, 'test-results'),
    metadata: { e2eProject: project, displayName: config.display_name, runId: process.env.E2E_RUN_ID, browser: config.browser },
    use: {
      ...device,
      baseURL: resolved.baseUrl,
      httpCredentials,
      locale: config.locale,
      timezoneId: config.timezone,
      viewport: { ...defaultViewport },
      actionTimeout: config.timeouts.action,
      navigationTimeout: config.timeouts.navigation,
      trace: config.evidence.trace,
      screenshot: 'only-on-failure',
      video: config.evidence.video,
      launchOptions: { slowMo: slowMoFor(config) }
    },
    projects
  }
}
