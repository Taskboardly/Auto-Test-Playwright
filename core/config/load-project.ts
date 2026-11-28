/**
 * Đọc projects/<p>/config.yaml + env file → ResolvedProject (DESIGN §2).
 *
 * Ưu tiên giá trị: ghi đè từ CLI > biến shell > env file > config.yaml > mặc định.
 * Biến env để TRỐNG (`E2E_SLOW_MO=`) = không đặt → dùng mặc định (sửa bẫy bộ cũ, CHANGES #3).
 * Mọi giá trị enum/số đều được kiểm tra, sai → lỗi tiếng Việt kèm đường dẫn field.
 */
import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import YAML from 'yaml'
import { DEFAULT_VIEWPORT_KEY, PRESET_KEYS, VIEWPORT_PRESETS, isViewportKey, resolveViewport } from './presets'
import type {
  BrowserName,
  CaptureMode,
  EvidenceLang,
  ProjectConfig,
  ResolvedProject,
  RoleConfig,
  RunIdMode,
  Step,
  TestCase,
  TestCaseFile,
  TraceMode,
  VideoMode,
  ViewportKey,
  ViewportSize
} from './types'
import { buildCells } from '../runner/matrix'

/** Thư mục gốc e2e-base (chứa playwright.config.ts). */
export const ROOT_DIR = path.resolve(__dirname, '..', '..')
export const PROJECTS_DIR = path.join(ROOT_DIR, 'projects')
/** Khung mẫu — không phải dự án chạy được. */
export const TEMPLATE_PROJECT = '_template'
export const CONFIG_FILE = 'config.yaml'

const BROWSERS: readonly BrowserName[] = ['chromium', 'firefox', 'webkit', 'chrome', 'msedge']
const CAPTURE_MODES: readonly CaptureMode[] = ['every_step', 'on_fail']
const VIDEO_MODES: readonly VideoMode[] = ['off', 'on', 'retain-on-failure']
const TRACE_MODES: readonly TraceMode[] = ['off', 'on', 'retain-on-failure']
const LANGS: readonly EvidenceLang[] = ['vi', 'en', 'ja']
const RUN_ID_MODES: readonly RunIdMode[] = ['datetime', 'ticket']

// ---------------------------------------------------------------- mặc định (DESIGN §2.1)

/**
 * Đang chạy trên CI? `CI=true`/`1`/`yes` = có; `CI=false`/`0`/`no`/`off`/trống = không.
 * (Bộ cũ dùng Boolean(process.env.CI) nên `CI=false` vẫn bị coi là CI — bẫy như E2E_SLOW_MO=.)
 */
export function isCi(): boolean {
  const value = envValue('CI')?.toLowerCase()
  return !!value && !['false', '0', 'no', 'off'].includes(value)
}

/**
 * Giá trị mặc định cho field THIẾU/để trống trong config.yaml.
 * CI=true chỉ ảnh hưởng retries.ci + cấm test.only (build-config); video/trace lấy theo config.yaml —
 * chỉ khi config.yaml để trống `evidence.video` / `evidence.trace` thì mặc định trên CI mới là retain-on-failure (F-19).
 * Template config.yaml khai rõ `video: off` / `trace: off` nên CI=true KHÔNG tự bật video/trace.
 */
export function defaultConfig(name: string): ProjectConfig {
  const ci = isCi()
  return {
    name,
    display_name: name,
    browser: 'chromium',
    locale: 'ja-JP',
    timezone: 'Asia/Tokyo',
    timeouts: { test: 120_000, expect: 15_000, action: 15_000, navigation: 60_000 },
    retries: { local: 0, ci: 1 },
    workers: 1,
    viewport_default: DEFAULT_VIEWPORT_KEY,
    responsive: {
      enabled: false,
      viewports: ['desktop-1920x1080', 'tablet-1024x1366', 'mobile-375x812'],
      custom: {}
    },
    zoom: { enabled: false, levels: [50, 75, 100, 125, 150, 200] },
    evidence: {
      capture: 'every_step',
      full_page_on_fail: true,
      language: 'vi',
      scale: 1,
      video: ci ? 'retain-on-failure' : 'off',
      slow_mo: null,
      trace: ci ? 'retain-on-failure' : 'off',
      request_log: true,
      cursor: true
    },
    run_id: {
      mode: 'datetime',
      ticket_pattern: '\\b([A-Za-z][A-Za-z0-9]{1,9})[-_]?DEV[-_]?(\\d+)(?!\\d)',
      ticket_format: '{1}_DEV-{2}'
    },
    http_auth: { user_env: 'E2E_HTTP_AUTH_USER', password_env: 'E2E_HTTP_AUTH_PASSWORD' },
    roles: {},
    test_cases: ['test-cases/*.xlsx', 'test-cases/*.yaml', 'test-cases/*.csv'],
    elements: ['elements/*.yaml'],
    data: ['data/*.yaml']
  }
}

// ---------------------------------------------------------------- liệt kê

/** Tên các dự án trong projects/ (có config.yaml), trừ _template. */
export function listProjects(): string[] {
  if (!fs.existsSync(PROJECTS_DIR)) return []
  return fs
    .readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== TEMPLATE_PROJECT && !e.name.startsWith('.'))
    .filter((e) => fs.existsSync(path.join(PROJECTS_DIR, e.name, CONFIG_FILE)))
    .map((e) => e.name)
    .sort()
}

/** Đường dẫn tuyệt đối projects/<name>; không có → lỗi liệt kê dự án hiện có. */
export function projectRoot(name: string): string {
  const clean = String(name ?? '').trim()
  const root = path.join(PROJECTS_DIR, clean)
  if (!clean || clean === TEMPLATE_PROJECT || !fs.existsSync(path.join(root, CONFIG_FILE))) {
    const available = listProjects()
    throw new Error(
      `Không tìm thấy dự án "${clean}" (cần file projects/${clean || '<tên>'}/${CONFIG_FILE}). ` +
        (available.length
          ? `Dự án hiện có: ${available.join(', ')}.`
          : `Chưa có dự án nào — copy projects/${TEMPLATE_PROJECT}/ thành projects/<tên>/ rồi điền config.yaml.`)
    )
  }
  return root
}

/** Tên file env trong projects/<p>/env/ (vd `dev.env`, `.env`), bỏ `*.example`. */
export function listEnvFiles(project: string): string[] {
  const dir = path.join(projectRoot(project), 'env')
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.env') && !e.name.includes('.example'))
    .map((e) => e.name)
    .sort()
}

/**
 * Chọn env file: `envFile` là tên trong env/ (`dev` hoặc `dev.env`), đường dẫn tương đối
 * từ gốc e2e-base, hoặc tuyệt đối. Không truyền → E2E_ENV_FILE → nếu env/ có đúng 1 file thì
 * dùng luôn, còn lại null (biến phải có sẵn trong shell).
 */
export function resolveEnvFile(project: string, envFile?: string | null): string | null {
  const root = projectRoot(project)
  const wanted = (envFile ?? process.env.E2E_ENV_FILE ?? '').trim()
  if (!wanted) {
    const files = listEnvFiles(project)
    return files.length === 1 ? path.join(root, 'env', files[0]) : null
  }
  const candidates = [
    path.join(root, 'env', wanted),
    path.join(root, 'env', `${wanted}.env`),
    path.isAbsolute(wanted) ? wanted : path.resolve(ROOT_DIR, wanted)
  ]
  const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile())
  if (!found) {
    const files = listEnvFiles(project)
    throw new Error(
      `Không tìm thấy env file "${wanted}" của dự án ${project}. ` +
        (files.length
          ? `File có trong projects/${project}/env/: ${files.join(', ')}.`
          : `Hãy copy projects/${project}/env/.env.example thành projects/${project}/env/<tên>.env và điền giá trị.`)
    )
  }
  return found
}

// ---------------------------------------------------------------- env file

/** Biến shell lúc nạp module — luôn thắng env file, kể cả khi đổi env file trong cùng process. */
const shellEnv: Record<string, string | undefined> = { ...process.env }
let appliedKeys: string[] = []

/** Nạp env file vào process.env, KHÔNG ghi đè biến shell đã có (giống dotenv override:false). */
export function applyEnvFile(file: string): Record<string, string> {
  const parsed = dotenv.parse(fs.readFileSync(file))
  // Gỡ biến do env file trước đó đặt (CLI đổi môi trường trong cùng process)
  for (const key of appliedKeys) {
    if (shellEnv[key] === undefined) delete process.env[key]
  }
  appliedKeys = []
  for (const [key, value] of Object.entries(parsed)) {
    if (shellEnv[key] !== undefined) continue
    process.env[key] = value
    appliedKeys.push(key)
  }
  return parsed
}

/** Giá trị env đã trim; trống/không có → undefined (trống = không đặt). */
export function envValue(name: string): string | undefined {
  const value = process.env[name]
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

// ---------------------------------------------------------------- validate

class Problems {
  readonly list: string[] = []
  constructor(private readonly source: string) {}
  add(field: string, message: string): void {
    this.list.push(`${field}: ${message}`)
  }
  throwIfAny(): void {
    if (this.list.length === 0) return
    throw new Error(`Lỗi cấu hình ${this.source}:\n${this.list.map((l) => `  - ${l}`).join('\n')}`)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function show(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : JSON.stringify(value)
}

function asString(p: Problems, field: string, value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  p.add(field, `phải là chuỗi, đang là ${show(value)}`)
  return fallback
}

function asBool(p: Problems, field: string, value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    if (['true', 'yes', 'on', '1'].includes(v)) return true
    if (['false', 'no', 'off', '0'].includes(v)) return false
  }
  p.add(field, `phải là true/false, đang là ${show(value)}`)
  return fallback
}

function asNumber(
  p: Problems,
  field: string,
  value: unknown,
  fallback: number,
  opts: { min?: number; integer?: boolean } = {}
): number {
  if (value === undefined || value === null || value === '') return fallback
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
  const kind = opts.integer ? 'số nguyên' : 'số'
  if (!Number.isFinite(n) || (opts.integer && !Number.isInteger(n))) {
    p.add(field, `phải là ${kind}, đang là ${show(value)}`)
    return fallback
  }
  if (opts.min !== undefined && n < opts.min) {
    p.add(field, `phải ≥ ${opts.min}, đang là ${n}`)
    return fallback
  }
  return n
}

function asEnum<T extends string>(p: Problems, field: string, value: unknown, allowed: readonly T[], fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback
  // YAML 1.1 đọc `on`/`off` thành boolean — quy về chuỗi cho tester đỡ vấp
  const text = typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value).trim().toLowerCase()
  if ((allowed as readonly string[]).includes(text)) return text as T
  p.add(field, `giá trị ${show(value)} không hợp lệ (cho phép: ${allowed.join(' | ')})`)
  return fallback
}

function asStringList(p: Problems, field: string, value: unknown, fallback: string[]): string[] {
  if (value === undefined || value === null) return fallback
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[;,]/) : null
  if (!raw) {
    p.add(field, `phải là danh sách chuỗi, đang là ${show(value)}`)
    return fallback
  }
  return raw.map((v) => String(v).trim()).filter(Boolean)
}

function asNumberList(p: Problems, field: string, value: unknown, fallback: number[], min = 0): number[] {
  if (value === undefined || value === null) return fallback
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[;,]/) : null
  if (!raw) {
    p.add(field, `phải là danh sách số, đang là ${show(value)}`)
    return fallback
  }
  const out: number[] = []
  raw.forEach((v, i) => {
    const n = asNumber(p, `${field}[${i}]`, v, NaN)
    if (Number.isFinite(n)) {
      if (n <= min) p.add(`${field}[${i}]`, `phải > ${min}, đang là ${n}`)
      else out.push(n)
    }
  })
  return out
}

function asViewportSize(p: Problems, field: string, value: unknown): ViewportSize | null {
  if (!isPlainObject(value)) {
    p.add(field, `phải là { width: <số>, height: <số> }, đang là ${show(value)}`)
    return null
  }
  const width = asNumber(p, `${field}.width`, value.width, NaN, { min: 1, integer: true })
  const height = asNumber(p, `${field}.height`, value.height, NaN, { min: 1, integer: true })
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  return { width, height }
}

function asStep(p: Problems, field: string, value: unknown, index: number): Step | null {
  if (!isPlainObject(value)) {
    p.add(field, `mỗi bước phải là { keyword, target, value }, đang là ${show(value)}`)
    return null
  }
  const keyword = asString(p, `${field}.keyword`, value.keyword, '')
  if (!keyword) p.add(`${field}.keyword`, 'thiếu keyword (vd fill, click, goto)')
  const step: Step = {
    no: asNumber(p, `${field}.no`, value.no, index + 1, { min: 1, integer: true }),
    keyword,
    target: asString(p, `${field}.target`, value.target, ''),
    value: asString(p, `${field}.value`, value.value, ''),
    description: asString(p, `${field}.description`, value.description, '')
  }
  if (value.capture !== undefined && value.capture !== null) {
    step.capture = asBool(p, `${field}.capture`, value.capture, false)
  }
  return step
}

function asRole(p: Problems, field: string, name: string, value: unknown): RoleConfig | null {
  if (!isPlainObject(value)) {
    p.add(field, `role "${name}" phải là object có login + required_env`)
    return null
  }
  const login = isPlainObject(value.login) ? value.login : null
  if (!login) {
    p.add(`${field}.login`, 'thiếu (cần url, steps, success)')
    return null
  }
  const url = asString(p, `${field}.login.url`, login.url, '')
  if (!url) p.add(`${field}.login.url`, 'thiếu URL màn đăng nhập (vd /login)')

  const rawSteps = Array.isArray(login.steps) ? login.steps : null
  if (!rawSteps || rawSteps.length === 0) p.add(`${field}.login.steps`, 'thiếu danh sách bước đăng nhập')
  const steps = (rawSteps ?? [])
    .map((s, i) => asStep(p, `${field}.login.steps[${i}]`, s, i))
    .filter((s): s is Step => s !== null)

  const success: RoleConfig['login']['success'] = {}
  if (isPlainObject(login.success)) {
    const urlContains = asString(p, `${field}.login.success.url_contains`, login.success.url_contains, '')
    const visible = asString(p, `${field}.login.success.visible`, login.success.visible, '')
    if (urlContains) success.url_contains = urlContains
    if (visible) success.visible = visible
  }
  if (!success.url_contains && !success.visible) {
    p.add(`${field}.login.success`, 'cần url_contains (vd /dashboard) hoặc visible (vd nav.logout) để biết đăng nhập thành công')
  }

  const role: RoleConfig = {
    login: { url, steps, success },
    required_env: asStringList(p, `${field}.required_env`, value.required_env, [])
  }
  const hint = asString(p, `${field}.login.failure_hint`, login.failure_hint, '')
  if (hint) role.login.failure_hint = hint
  return role
}

/**
 * Chuẩn hoá object thô (từ YAML hoặc đã merge) thành ProjectConfig đầy đủ:
 * điền mặc định cho field thiếu, kiểm tra kiểu/enum, gom mọi lỗi rồi báo 1 lần.
 */
export function normalizeConfig(raw: unknown, folderName: string, source: string): ProjectConfig {
  const p = new Problems(source)
  const d = defaultConfig(folderName)
  const r: Record<string, unknown> = isPlainObject(raw) ? raw : {}
  if (raw !== undefined && raw !== null && !isPlainObject(raw)) {
    p.add('(gốc)', 'file phải là object YAML (key: value), không phải danh sách hay chuỗi')
  }

  const name = asString(p, 'name', r.name, d.name)
  if (name !== folderName) {
    p.add('name', `phải bằng tên thư mục dự án "${folderName}" (đang là "${name}")`)
  }

  const timeouts = isPlainObject(r.timeouts) ? r.timeouts : {}
  const retries = isPlainObject(r.retries) ? r.retries : {}
  const responsive = isPlainObject(r.responsive) ? r.responsive : {}
  const zoom = isPlainObject(r.zoom) ? r.zoom : {}
  const evidence = isPlainObject(r.evidence) ? r.evidence : {}
  const runId = isPlainObject(r.run_id) ? r.run_id : {}
  const httpAuth = isPlainObject(r.http_auth) ? r.http_auth : {}

  const custom: Record<string, ViewportSize> = {}
  if (responsive.custom !== undefined && responsive.custom !== null) {
    if (!isPlainObject(responsive.custom)) {
      p.add('responsive.custom', 'phải là { <tên>: { width, height } }')
    } else {
      for (const [key, value] of Object.entries(responsive.custom)) {
        const size = asViewportSize(p, `responsive.custom.${key}`, value)
        if (size) custom[key.trim()] = size
      }
    }
  }

  const slowMoRaw = evidence.slow_mo
  const slowMo =
    slowMoRaw === undefined || slowMoRaw === null || slowMoRaw === '' || slowMoRaw === 'null'
      ? null
      : asNumber(p, 'evidence.slow_mo', slowMoRaw, 0, { min: 0 })

  const roles: Record<string, RoleConfig> = {}
  if (r.roles !== undefined && r.roles !== null) {
    if (!isPlainObject(r.roles)) {
      p.add('roles', 'phải là { <tên role>: { login, required_env } } (rỗng = không đăng nhập)')
    } else {
      for (const [roleName, value] of Object.entries(r.roles)) {
        const key = roleName.trim()
        if (!/^[A-Za-z0-9_-]+$/.test(key)) {
          p.add(`roles.${roleName}`, 'tên role chỉ gồm chữ/số/_/- (dùng làm tên file state và tên project)')
          continue
        }
        const role = asRole(p, `roles.${key}`, key, value)
        if (role) roles[key] = role
      }
    }
  }

  const ticketPattern = asString(p, 'run_id.ticket_pattern', runId.ticket_pattern, d.run_id.ticket_pattern)
  try {
    new RegExp(ticketPattern, 'i')
  } catch (error) {
    p.add('run_id.ticket_pattern', `regex không hợp lệ: ${(error as Error).message}`)
  }

  const config: ProjectConfig = {
    name,
    display_name: asString(p, 'display_name', r.display_name, name) || name,
    browser: asEnum(p, 'browser', r.browser, BROWSERS, d.browser),
    locale: asString(p, 'locale', r.locale, d.locale) || d.locale,
    timezone: asString(p, 'timezone', r.timezone, d.timezone) || d.timezone,
    timeouts: {
      test: asNumber(p, 'timeouts.test', timeouts.test, d.timeouts.test, { min: 1, integer: true }),
      expect: asNumber(p, 'timeouts.expect', timeouts.expect, d.timeouts.expect, { min: 1, integer: true }),
      action: asNumber(p, 'timeouts.action', timeouts.action, d.timeouts.action, { min: 1, integer: true }),
      navigation: asNumber(p, 'timeouts.navigation', timeouts.navigation, d.timeouts.navigation, { min: 1, integer: true })
    },
    retries: {
      local: asNumber(p, 'retries.local', retries.local, d.retries.local, { min: 0, integer: true }),
      ci: asNumber(p, 'retries.ci', retries.ci, d.retries.ci, { min: 0, integer: true })
    },
    workers: asNumber(p, 'workers', r.workers, d.workers, { min: 1, integer: true }),
    viewport_default: asString(p, 'viewport_default', r.viewport_default, d.viewport_default) || d.viewport_default,
    responsive: {
      enabled: asBool(p, 'responsive.enabled', responsive.enabled, d.responsive.enabled),
      viewports: asStringList(p, 'responsive.viewports', responsive.viewports, d.responsive.viewports),
      custom
    },
    zoom: {
      enabled: asBool(p, 'zoom.enabled', zoom.enabled, d.zoom.enabled),
      levels: asNumberList(p, 'zoom.levels', zoom.levels, d.zoom.levels)
    },
    evidence: {
      capture: asEnum(p, 'evidence.capture', evidence.capture, CAPTURE_MODES, d.evidence.capture),
      full_page_on_fail: asBool(p, 'evidence.full_page_on_fail', evidence.full_page_on_fail, d.evidence.full_page_on_fail),
      language: asEnum(p, 'evidence.language', evidence.language, LANGS, d.evidence.language),
      scale: asNumber(p, 'evidence.scale', evidence.scale, d.evidence.scale, { min: 0.1 }),
      video: asEnum(p, 'evidence.video', evidence.video, VIDEO_MODES, d.evidence.video),
      slow_mo: slowMo,
      trace: asEnum(p, 'evidence.trace', evidence.trace, TRACE_MODES, d.evidence.trace),
      request_log: asBool(p, 'evidence.request_log', evidence.request_log, d.evidence.request_log),
      cursor: asBool(p, 'evidence.cursor', evidence.cursor, d.evidence.cursor)
    },
    run_id: {
      mode: asEnum(p, 'run_id.mode', runId.mode, RUN_ID_MODES, d.run_id.mode),
      ticket_pattern: ticketPattern,
      ticket_format: asString(p, 'run_id.ticket_format', runId.ticket_format, d.run_id.ticket_format) || d.run_id.ticket_format
    },
    http_auth: {
      user_env: asString(p, 'http_auth.user_env', httpAuth.user_env, d.http_auth.user_env) || d.http_auth.user_env,
      password_env:
        asString(p, 'http_auth.password_env', httpAuth.password_env, d.http_auth.password_env) || d.http_auth.password_env
    },
    roles,
    test_cases: asStringList(p, 'test_cases', r.test_cases, d.test_cases),
    elements: asStringList(p, 'elements', r.elements, d.elements),
    data: asStringList(p, 'data', r.data, d.data)
  }

  // Viewport phải hiểu được (preset / custom / "WxH")
  const badViewport = (field: string, key: string) =>
    p.add(field, `không hiểu viewport "${key}" (preset: ${PRESET_KEYS.join(', ')}; hoặc "RộngxCao"; hoặc responsive.custom)`)
  if (!isViewportKey(config.viewport_default, custom)) badViewport('viewport_default', config.viewport_default)
  config.responsive.viewports.forEach((key, i) => {
    if (!isViewportKey(key, custom)) badViewport(`responsive.viewports[${i}]`, key)
  })
  if (config.responsive.enabled && config.responsive.viewports.length === 0) {
    p.add('responsive.viewports', 'responsive.enabled = true nhưng danh sách viewport rỗng')
  }
  if (config.zoom.enabled && config.zoom.levels.length === 0) {
    p.add('zoom.levels', 'zoom.enabled = true nhưng danh sách mức zoom rỗng')
  }

  p.throwIfAny()
  return config
}

// ---------------------------------------------------------------- ghi đè từ env / CLI

/** Ghi đè evidence.* / browser / workers bằng biến môi trường (shell hoặc env file). */
export function applyEnvOverrides(config: ProjectConfig): ProjectConfig {
  const p = new Problems('biến môi trường')
  const out: ProjectConfig = { ...config, evidence: { ...config.evidence } }
  const label = (name: string) => `${name} (biến môi trường)`

  const browser = envValue('E2E_BROWSER')
  if (browser) out.browser = asEnum(p, label('E2E_BROWSER'), browser, BROWSERS, config.browser)

  const workers = envValue('E2E_WORKERS')
  if (workers) out.workers = asNumber(p, label('E2E_WORKERS'), workers, config.workers, { min: 1, integer: true })

  const video = envValue('E2E_VIDEO')
  if (video) out.evidence.video = asEnum(p, label('E2E_VIDEO'), video, VIDEO_MODES, config.evidence.video)

  const trace = envValue('E2E_TRACE')
  if (trace) out.evidence.trace = asEnum(p, label('E2E_TRACE'), trace, TRACE_MODES, config.evidence.trace)

  // E2E_SLOW_MO trống = mặc định (sửa bẫy bộ cũ); số ≥ 0 = ép, kể cả 0
  const slowMo = envValue('E2E_SLOW_MO')
  if (slowMo) out.evidence.slow_mo = asNumber(p, label('E2E_SLOW_MO'), slowMo, 0, { min: 0 })

  const scale = envValue('E2E_EVIDENCE_SCALE')
  if (scale) out.evidence.scale = asNumber(p, label('E2E_EVIDENCE_SCALE'), scale, config.evidence.scale, { min: 0.1 })

  const lang = envValue('E2E_EVIDENCE_LANG')
  if (lang) out.evidence.language = asEnum(p, label('E2E_EVIDENCE_LANG'), lang, LANGS, config.evidence.language)

  const capture = envValue('E2E_EVIDENCE_CAPTURE')
  if (capture) out.evidence.capture = asEnum(p, label('E2E_EVIDENCE_CAPTURE'), capture, CAPTURE_MODES, config.evidence.capture)

  const cursor = envValue('E2E_EVIDENCE_CURSOR')
  if (cursor) out.evidence.cursor = asBool(p, label('E2E_EVIDENCE_CURSOR'), cursor, config.evidence.cursor)

  const requestLog = envValue('E2E_EVIDENCE_REQUEST_LOG')
  if (requestLog) out.evidence.request_log = asBool(p, label('E2E_EVIDENCE_REQUEST_LOG'), requestLog, config.evidence.request_log)

  const fullPage = envValue('E2E_EVIDENCE_FULL_PAGE_ON_FAIL')
  if (fullPage) {
    out.evidence.full_page_on_fail = asBool(p, label('E2E_EVIDENCE_FULL_PAGE_ON_FAIL'), fullPage, config.evidence.full_page_on_fail)
  }

  p.throwIfAny()
  return out
}

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K]
}

/** Ghi đè từ CLI (thắng mọi nguồn khác). `baseUrl` thay cho E2E_BASE_URL. */
export type ProjectOverrides = DeepPartial<ProjectConfig> & { baseUrl?: string }

function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) return patch === undefined ? base : patch
  const out: Record<string, unknown> = isPlainObject(base) ? { ...base } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? deepMerge(out[key], value) : value
  }
  return out
}

// ---------------------------------------------------------------- resolve

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function readYaml(file: string): unknown {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`Không đọc được ${file}: ${(error as Error).message}`)
  }
  try {
    return YAML.parse(text)
  } catch (error) {
    throw new Error(`File ${path.relative(ROOT_DIR, file)} sai cú pháp YAML: ${(error as Error).message}`)
  }
}

/** Map key → kích thước: mọi preset + custom của dự án + key "WxH" đang dùng trong config. */
function buildViewportMap(config: ProjectConfig): Record<ViewportKey, ViewportSize> {
  const map: Record<ViewportKey, ViewportSize> = {}
  for (const [key, size] of Object.entries(VIEWPORT_PRESETS)) map[key] = { ...size }
  for (const [key, size] of Object.entries(config.responsive.custom)) map[key] = { ...size }
  for (const key of [config.viewport_default, ...config.responsive.viewports]) {
    if (!map[key]) map[key] = resolveViewport(key, config.responsive.custom)
  }
  return map
}

/** Role thiếu biến env bắt buộc → bị loại khỏi ma trận (F-17), trả về để CLI cảnh báo. */
export function checkRoles(config: ProjectConfig): { available: string[]; dropped: ResolvedProject['droppedRoles'] } {
  const available: string[] = []
  const dropped: ResolvedProject['droppedRoles'] = []
  for (const [role, def] of Object.entries(config.roles)) {
    const missing = def.required_env.filter((name) => envValue(name) === undefined)
    if (missing.length) dropped.push({ role, missing })
    else available.push(role)
  }
  return { available, dropped }
}

/** Role còn chạy được của 1 ResolvedProject (đã loại droppedRoles). */
export function availableRoles(resolved: Pick<ResolvedProject, 'config' | 'droppedRoles'>): string[] {
  const dropped = new Set(resolved.droppedRoles.map((d) => d.role))
  return Object.keys(resolved.config.roles).filter((r) => !dropped.has(r))
}

type Prepared = Omit<ResolvedProject, 'cells'> & { availableRoles: string[] }

/** Phần chung của resolveProject / resolveProjectSync: mọi thứ trừ đọc test case. */
function prepare(name: string, envFile?: string | null, overrides?: ProjectOverrides): Prepared {
  const root = projectRoot(name)
  const folderName = path.basename(root)
  const yamlFile = path.join(root, CONFIG_FILE)
  const raw = readYaml(yamlFile)

  // Env file nạp TRƯỚC khi đọc biến (shell vẫn thắng)
  const envPath = resolveEnvFile(folderName, envFile)
  if (envPath) applyEnvFile(envPath)

  let config = normalizeConfig(raw, folderName, path.relative(ROOT_DIR, yamlFile))
  config = applyEnvOverrides(config)
  if (overrides) {
    const { baseUrl: _ignored, ...rest } = overrides
    config = normalizeConfig(deepMerge(config, rest), folderName, 'ghi đè từ CLI')
  }

  const baseUrlRaw = overrides?.baseUrl?.trim() || envValue('E2E_BASE_URL')
  if (!baseUrlRaw) {
    throw new Error(
      `Thiếu E2E_BASE_URL (URL site cần test). Khai trong projects/${folderName}/env/<tên>.env` +
        (envPath ? ` (đang dùng ${path.relative(ROOT_DIR, envPath)})` : ' rồi chọn env file đó khi chạy') +
        ' hoặc đặt biến môi trường E2E_BASE_URL.'
    )
  }
  if (!/^https?:\/\//i.test(baseUrlRaw)) {
    throw new Error(`E2E_BASE_URL phải bắt đầu bằng http:// hoặc https:// (đang là "${baseUrlRaw}").`)
  }

  const { available, dropped } = checkRoles(config)
  return {
    config,
    root,
    envFile: envPath,
    baseUrl: withoutTrailingSlash(baseUrlRaw),
    viewports: buildViewportMap(config),
    droppedRoles: dropped,
    availableRoles: available
  }
}

/** Ghép test case vào: role phải khai trong config, viewport của case phải hiểu được, rồi tính cells. */
function finish(prepared: Prepared, files: TestCaseFile[]): ResolvedProject {
  const { availableRoles: roles, ...base } = prepared
  const cases: TestCase[] = files.flatMap((f) => f.cases)
  const knownRoles = Object.keys(base.config.roles)
  const problems: string[] = []

  for (const testCase of cases) {
    const role = (testCase.role || '').trim()
    if (role && !knownRoles.includes(role)) {
      problems.push(
        `Test case ${testCase.id} (${testCase.source.file}) dùng role "${role}" chưa khai trong config.yaml → roles` +
          (knownRoles.length ? ` (đang có: ${knownRoles.join(', ')})` : ' (chưa khai role nào)')
      )
    }
    for (const key of testCase.viewports) {
      const k = String(key).trim()
      if (!k || base.viewports[k]) continue
      try {
        base.viewports[k] = resolveViewport(k, base.config.responsive.custom)
      } catch (error) {
        problems.push(`Test case ${testCase.id} (${testCase.source.file}): ${(error as Error).message}`)
      }
    }
  }
  if (problems.length) {
    throw new Error(`Lỗi test case của dự án ${base.config.name}:\n${problems.map((l) => `  - ${l}`).join('\n')}`)
  }

  return { ...base, cells: buildCells(base.config, base.viewports, cases, roles) }
}

/** Loader test case (agent keyword viết) — nạp lười để worker không kéo exceljs khi chỉ cần readResolvedFromEnv. */
function loaders(): typeof import('../keyword/loaders') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../keyword/loaders') as typeof import('../keyword/loaders')
}

/** Tham số 2 của resolveProject: tên env file, hoặc object { envFile, overrides } (cách CLI gọi). */
export type ResolveOptions = { envFile?: string | null; overrides?: ProjectOverrides }
type EnvFileArg = string | null | undefined | ResolveOptions

function resolveArgs(envFile: EnvFileArg, overrides?: ProjectOverrides): { envFile?: string | null; overrides?: ProjectOverrides } {
  if (envFile && typeof envFile === 'object') return { envFile: envFile.envFile, overrides: envFile.overrides ?? overrides }
  return { envFile, overrides }
}

/**
 * Đọc config.yaml + env file + test case → ResolvedProject (bản async: đọc được cả .xlsx).
 * CLI dùng hàm này; playwright.config.ts dùng bản sync bên dưới.
 */
export async function resolveProject(name: string, envFile?: EnvFileArg, overrides?: ProjectOverrides): Promise<ResolvedProject> {
  const args = resolveArgs(envFile, overrides)
  const prepared = prepare(name, args.envFile, args.overrides)
  const files = await loaders().loadTestCases({ root: prepared.root, config: prepared.config })
  return finish(prepared, files)
}

/**
 * Bản sync cho playwright.config.ts (defineConfig cần sync). Test case lấy qua
 * `loadTestCasesSync` (đọc .generated/<p>/cases.json do CLI ghi sẵn, không có thì chỉ parse yaml/csv).
 */
export function resolveProjectSync(name: string, envFile?: EnvFileArg, overrides?: ProjectOverrides): ResolvedProject {
  const args = resolveArgs(envFile, overrides)
  const prepared = prepare(name, args.envFile, args.overrides)
  const files = loaders().loadTestCasesSync({ root: prepared.root, config: prepared.config })
  return finish(prepared, files)
}

// ---------------------------------------------------------------- worker

let cachedFromEnv: ResolvedProject | null = null

/**
 * Worker/spec đọc lại ResolvedProject mà playwright.config.ts đã đặt vào E2E_CONFIG_JSON
 * (JSON, hoặc đường dẫn file .generated/<p>/resolved.json khi JSON quá dài cho biến env).
 */
export function readResolvedFromEnv(): ResolvedProject {
  if (cachedFromEnv) return cachedFromEnv
  const value = process.env.E2E_CONFIG_JSON?.trim()
  if (!value) {
    throw new Error(
      'Thiếu E2E_CONFIG_JSON — test phải được chạy qua playwright.config.ts của e2e-base ' +
        '(dùng `npm run test`, hoặc đặt E2E_PROJECT=<dự án> rồi `npx playwright test`).'
    )
  }
  const text = value.startsWith('{') ? value : fs.readFileSync(value, 'utf8')
  try {
    cachedFromEnv = JSON.parse(text) as ResolvedProject
  } catch (error) {
    throw new Error(`E2E_CONFIG_JSON không phải JSON hợp lệ: ${(error as Error).message}`)
  }
  return cachedFromEnv
}
