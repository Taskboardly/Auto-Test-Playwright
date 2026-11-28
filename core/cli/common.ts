/**
 * Hàm dùng chung cho CLI (run.ts / list-cases.ts): tìm dự án, env file,
 * nạp test case, ghi cache, in bảng. Không chứa logic chạy Playwright.
 *
 * Module config / keyword / export được nạp "lười" (import động, vẫn có kiểu)
 * để `--help` chạy tức thì và thiếu module thì báo lỗi tiếng Việt rõ ràng.
 */
import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'
import type { BrowserName, MatrixCell, ResolvedProject, TestCase, TestCaseFile } from '../config/types'
import { cellProjectName } from '../config/types'
import type { ValidationIssue } from '../keyword/validate'

export type { ValidationIssue }

// ---------------------------------------------------------------- đường dẫn

/** Gốc repo e2e-base (chứa package.json, projects/, core/). */
export const ROOT_DIR = path.resolve(__dirname, '..', '..')
export const PROJECTS_DIR = path.join(ROOT_DIR, 'projects')
/** Thư mục khung mẫu — không hiện trong menu, chỉ xem được bằng `--list`. */
export const TEMPLATE_PROJECT = '_template'

export const BROWSERS: readonly BrowserName[] = ['chromium', 'firefox', 'webkit', 'chrome', 'msedge']
export const VIDEO_MODES = ['off', 'on', 'retain-on-failure'] as const
export type VideoFlag = (typeof VIDEO_MODES)[number]

/** Lỗi do người dùng nhập sai / thiếu cấu hình: in 1 dòng gọn, thoát mã 1 (không in stack). */
export class CliError extends Error {}

export function fail(message: string): never {
  throw new CliError(message)
}

/** Đường dẫn hiển thị: tương đối với gốc repo cho ngắn. */
export function rel(file: string): string {
  const r = path.relative(ROOT_DIR, file)
  return r && !r.startsWith('..') ? r : file
}

export function projectDir(name: string): string {
  return path.join(PROJECTS_DIR, name)
}

// ---------------------------------------------------------------- nạp module khác (import động, có kiểu)

/** Import module khác trong core/; module chưa có → lỗi tiếng Việt thay vì stack trace. */
export async function importOther<T>(loader: () => Promise<T>, label: string): Promise<T> {
  try {
    return await loader()
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') {
      fail(`Thiếu module ${label} — chưa được tích hợp vào core/. Chi tiết: ${(error as Error).message}`)
    }
    throw error
  }
}

const configModule = () => importOther(() => import('../config/load-project'), 'core/config/load-project.ts (module config)')
const loadersModule = () => importOther(() => import('../keyword/loaders'), 'core/keyword/loaders (module keyword)')

/** Chạy hàm của module khác; lỗi cấu hình/định dạng (Error thường) → CliError để in gọn. */
async function guarded<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof CliError || process.env.E2E_DEBUG) throw error
    throw new CliError(error instanceof Error ? error.message : String(error))
  }
}

// ---------------------------------------------------------------- dự án / env

/** Danh sách dự án chạy được (projects/* có config.yaml, trừ _template) — uỷ quyền load-project.ts. */
export async function listProjects(): Promise<string[]> {
  const cfg = await configModule()
  return cfg.listProjects()
}

/** Kiểm tra tên dự án người dùng gõ (`--project`). `allowTemplate` = cho `_template` (chỉ để --list). */
export async function ensureProject(name: string, allowTemplate = false): Promise<string> {
  const trimmed = String(name ?? '').trim()
  if (allowTemplate && trimmed === TEMPLATE_PROJECT) {
    if (!fs.existsSync(projectDir(TEMPLATE_PROJECT))) fail(`Không có thư mục ${rel(projectDir(TEMPLATE_PROJECT))}.`)
    return trimmed
  }
  const cfg = await configModule()
  await guarded(() => cfg.projectRoot(trimmed)) // ném lỗi tiếng Việt kèm danh sách dự án hiện có
  return trimmed
}

export type EnvFileInfo = {
  /** Tên hiện trong menu / `--env`: `dev` cho file `env/dev.env`. */
  name: string
  /** Đường dẫn tuyệt đối. */
  file: string
}

/** `projects/<p>/env/*.env` (bỏ `*.example`) — uỷ quyền load-project.ts, thêm đường dẫn tuyệt đối. */
export async function listEnvFiles(project: string): Promise<EnvFileInfo[]> {
  const cfg = await configModule()
  const names = await guarded(() => cfg.listEnvFiles(project))
  return names.map((n) => ({ name: n.replace(/\.env$/, '') || n, file: path.join(projectDir(project), 'env', n) }))
}

/** `--env dev` | `dev.env` | đường dẫn → đường dẫn tuyệt đối; không có → lỗi liệt kê env hiện có. */
export async function resolveEnvFile(project: string, envArg: string): Promise<string> {
  const arg = envArg.trim()
  if (!arg) fail('Giá trị --env trống.')
  const cfg = await configModule()
  const found = await guarded(() => cfg.resolveEnvFile(project, arg))
  if (!found) fail(`Không tìm thấy env file "${arg}" của dự án ${project}.`)
  return found
}

export function parseBrowser(value: string): BrowserName {
  const v = value.trim().toLowerCase()
  if ((BROWSERS as readonly string[]).includes(v)) return v as BrowserName
  fail(`Browser "${value}" không hợp lệ. Chọn 1 trong: ${BROWSERS.join(', ')}.`)
}

export function parseVideo(value: string): VideoFlag {
  const v = value.trim().toLowerCase()
  if ((VIDEO_MODES as readonly string[]).includes(v)) return v as VideoFlag
  fail(`--video "${value}" không hợp lệ. Chọn 1 trong: ${VIDEO_MODES.join(', ')}.`)
}

export function parseWorkers(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) fail(`--workers "${value}" không hợp lệ: cần số nguyên ≥ 1.`)
  return n
}

// ---------------------------------------------------------------- resolve / nạp case / cache

/**
 * config.yaml + env file (+ test case để tính cell) → ResolvedProject.
 * `envFile` = đường dẫn tuyệt đối hoặc null (load-project tự chọn: E2E_ENV_FILE → file duy nhất → null).
 */
export async function loadProject(project: string, envFile: string | null): Promise<ResolvedProject> {
  const cfg = await configModule()
  return guarded(() => cfg.resolveProject(project, envFile))
}

/** Nạp mọi file test case (xlsx / csv / yaml theo `test_cases` trong config). */
export async function loadCases(resolved: ResolvedProject): Promise<TestCaseFile[]> {
  const loaders = await loadersModule()
  return guarded(() => loaders.loadTestCases({ root: resolved.root, config: resolved.config }))
}

/**
 * Ghi `.generated/<project>/cases.json` (định dạng của loaders/index.ts) để playwright.config
 * (`resolveProjectSync` → `loadTestCasesSync`) đọc được Excel mà không parse lại. Trả về đường dẫn file.
 */
export async function writeCasesCache(resolved: ResolvedProject, files: TestCaseFile[]): Promise<string> {
  const loaders = await loadersModule()
  return guarded(() => loaders.writeCasesCache({ root: resolved.root, config: resolved.config }, files))
}

/**
 * Kiểm file test case (cột, keyword, đối tượng có trong từ điển, role, viewport...) — DESIGN §7.
 * Từ điển phần tử nạp bằng loaders.loadElements rồi đưa cho validate.validateProject.
 */
export async function validateCases(resolved: ResolvedProject, files: TestCaseFile[]): Promise<ValidationIssue[]> {
  const loaders = await loadersModule()
  const validate = await importOther(() => import('../keyword/validate'), 'core/keyword/validate.ts (module keyword)')
  return guarded(() => {
    const dict = loaders.loadElements({ root: resolved.root, config: resolved.config })
    return validate.validateProject(resolved, files, dict)
  })
}

/** Chỉ lỗi (không tính cảnh báo). */
export function onlyErrors(issues: ValidationIssue[]): ValidationIssue[] {
  return issues.filter((i) => i.level === 'error')
}

// ---------------------------------------------------------------- test case helpers

export function allCases(files: TestCaseFile[]): TestCase[] {
  return files.flatMap((f) => f.cases)
}

export function allTags(files: TestCaseFile[]): string[] {
  const set = new Set<string>()
  for (const c of allCases(files)) for (const t of c.tags) if (t.trim()) set.add(t.trim())
  return [...set].sort()
}

/** Tìm case theo mã (không phân biệt hoa/thường). */
export function findCase(files: TestCaseFile[], id: string): TestCase | undefined {
  const key = id.trim().toLowerCase()
  return allCases(files).find((c) => c.id.toLowerCase() === key)
}

export function casesByTag(files: TestCaseFile[], tag: string): TestCase[] {
  const key = tag.trim().toLowerCase()
  return allCases(files).filter((c) => c.tags.some((t) => t.trim().toLowerCase() === key))
}

/** `--file cases.xlsx` khớp tên file, đuôi đường dẫn, hoặc đường dẫn đầy đủ (không phân biệt hoa/thường). */
export function findCaseFile(files: TestCaseFile[], arg: string): TestCaseFile | undefined {
  const norm = (s: string) => s.replace(/\\/g, '/').toLowerCase()
  const key = norm(arg.trim())
  const abs = norm(path.resolve(ROOT_DIR, arg.trim()))
  return files.find((f) => {
    const file = norm(f.file)
    const fileAbs = norm(path.resolve(ROOT_DIR, f.file))
    return path.posix.basename(file) === key || file === key || fileAbs === abs || file.endsWith('/' + key)
  })
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Regex cho `--grep`: khớp `<Mã case> |` ở đầu tên test (`TC-001 | Màn — Tên`);
 * có ` \|` phía sau nên TC-1 không khớp nhầm TC-10.
 */
export function grepForCases(cases: readonly Pick<TestCase, 'id'>[]): string {
  const parts = [...new Set(cases.map((c) => escapeRegex(c.id) + ' \\|'))]
  return parts.length === 1 ? parts[0] : `(${parts.join('|')})`
}

// ---------------------------------------------------------------- run-id / evidence

/** Run-id mặc định `YYYY-MM-DD_HH-mm-ss` theo giờ máy (cùng định dạng build-config.formatDateTimeRunId). */
export function datetimeRunId(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`
  )
}

/** Gốc evidence (E2E_EVIDENCE_DIR, mặc định `evidence/` trong repo). */
export function evidenceRoot(): string {
  return path.resolve(ROOT_DIR, process.env.E2E_EVIDENCE_DIR?.trim() || 'evidence')
}

export function evidenceDir(project: string, runId: string): string {
  return path.join(evidenceRoot(), project, runId)
}

/** Các run-id đã có evidence của dự án, mới nhất trước. */
export function listRunIds(project: string): string[] {
  const dir = path.join(evidenceRoot(), project)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({ name: d.name, mtime: fs.statSync(path.join(dir, d.name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .map((d) => d.name)
}

/**
 * Xuất evidence gửi khách (zip + docx) qua thư viện core/export/export.ts.
 * (Không import core/cli/export.ts vì file đó tự chạy main() với process.argv khi được nạp.)
 * Trả về đường dẫn zip.
 */
export async function exportEvidence(project: string, runId: string, outDir?: string): Promise<string> {
  const mod = await importOther(() => import('../export/export'), 'core/export/export.ts (module export)')
  return guarded(() => mod.exportRun({ project, runId, outDir, rootDir: ROOT_DIR }))
}

// ---------------------------------------------------------------- bảng console

/** Độ rộng hiển thị: chữ Nhật/Trung/Hàn (fullwidth) = 2 cột, dấu kết hợp = 0. */
export function displayWidth(text: string): number {
  let w = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp < 0x20 || (cp >= 0x300 && cp <= 0x36f) || cp === 0x200b || cp === 0xfe0f) continue
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe4f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd)
    w += wide ? 2 : 1
  }
  return w
}

export function truncate(text: string, max: number): string {
  if (displayWidth(text) <= max) return text
  let out = ''
  for (const ch of text) {
    if (displayWidth(out + ch) > max - 1) break
    out += ch
  }
  return out + '…'
}

function padDisplay(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)))
}

/** Bảng text `A | B | C` có dòng kẻ dưới header. `maxWidths[i]` cắt cột dài. */
export function formatTable(headers: string[], rows: string[][], maxWidths: (number | undefined)[] = []): string {
  const cell = (v: string | undefined, i: number) => {
    const s = (v ?? '').replace(/\s+/g, ' ').trim()
    const max = maxWidths[i]
    return max ? truncate(s, max) : s
  }
  const body = rows.map((r) => headers.map((_, i) => cell(r[i], i)))
  const widths = headers.map((h, i) => Math.max(displayWidth(h), ...body.map((r) => displayWidth(r[i]))))
  const line = (r: string[]) => r.map((v, i) => padDisplay(v, widths[i])).join(' | ').trimEnd()
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('-+-'), ...body.map(line)].join('\n')
}

/** In danh sách case theo từng file: ID | màn | tên | role | viewports | zooms | tags | skip. */
export function printCaseTable(files: TestCaseFile[]): void {
  const headers = ['ID', 'Màn hình', 'Tên case', 'Role', 'Viewports', 'Zooms', 'Tags', 'Bỏ qua (lý do)']
  let total = 0
  let skipped = 0
  for (const f of files) {
    console.log('')
    console.log(`📄 ${rel(f.file)} (${f.cases.length} case)`)
    const rows = f.cases.map((c) => [
      c.id,
      c.screen,
      c.name,
      c.role || '(không đăng nhập)',
      c.viewports.join('; '),
      c.zooms.join('; '),
      c.tags.join('; '),
      c.skipReason
    ])
    console.log(formatTable(headers, rows, [undefined, 24, 60, 16, 40, 20, 24, 30]))
    total += f.cases.length
    skipped += f.cases.filter((c) => c.skipReason.trim()).length
  }
  console.log('')
  console.log(`Tổng: ${total} case trong ${files.length} file` + (skipped ? ` (${skipped} case bỏ qua)` : ''))
}

/** Bảng lỗi validate tiếng Việt: File | Vị trí | Case | Lỗi (message đã gộp sẵn cách sửa). */
export function printValidationTable(issues: ValidationIssue[]): void {
  const errors = onlyErrors(issues)
  const warnings = issues.filter((i) => i.level === 'warning')
  const rows = (list: ValidationIssue[]) => list.map((i) => [i.file ? rel(i.file) : '', i.location ?? '', i.caseId ?? '', i.message])
  if (errors.length) {
    console.log('')
    console.log(`❌ File test case có ${errors.length} lỗi — sửa xong rồi chạy lại:`)
    console.log(formatTable(['File', 'Vị trí', 'Case', 'Lỗi'], rows(errors), [36, 28, 16, 120]))
  }
  if (warnings.length) {
    console.log('')
    console.log(`⚠️ ${warnings.length} cảnh báo (vẫn chạy được):`)
    console.log(formatTable(['File', 'Vị trí', 'Case', 'Cảnh báo'], rows(warnings), [36, 28, 16, 120]))
  }
}

/** Cảnh báo role bị loại khỏi ma trận vì thiếu biến env (hành vi F-17). */
export function printDroppedRoles(resolved: Pick<ResolvedProject, 'droppedRoles'>): void {
  for (const d of resolved.droppedRoles ?? []) {
    console.log(`⚠️ Role "${d.role}" bị bỏ qua vì thiếu biến môi trường: ${d.missing.join(', ')} — case của role này sẽ không chạy.`)
  }
}

export function cellNames(cells: MatrixCell[]): string[] {
  return cells.map(cellProjectName)
}

/**
 * In danh sách case của 1 dự án (dùng cho `--list` và `npm run list`).
 * Chỉ đọc config.yaml + file test case (không cần E2E_BASE_URL), nên xem được cả `_template`;
 * env file (nếu có) chỉ dùng để báo role nào bị loại vì thiếu biến.
 */
export async function printProjectCases(project: string, envArg?: string): Promise<void> {
  const name = await ensureProject(project, true)
  const cfg = await configModule()
  const loaders = await loadersModule()
  const root = projectDir(name)
  const isTemplate = name === TEMPLATE_PROJECT
  if (isTemplate) console.log('ℹ️ _template là khung mẫu — chỉ xem case mẫu, không chạy được. Copy thành projects/<tên> để chạy.')

  // config.yaml → ProjectConfig (validate + điền mặc định); _template đọc lỗi thì dùng mặc định
  const yamlFile = path.join(root, 'config.yaml')
  let config = cfg.defaultConfig(name)
  if (fs.existsSync(yamlFile)) {
    try {
      config = await guarded(() => cfg.normalizeConfig(YAML.parse(fs.readFileSync(yamlFile, 'utf8')), name, rel(yamlFile)))
    } catch (error) {
      if (!isTemplate) throw error
      console.log(`⚠️ Không đọc được ${rel(yamlFile)} (${(error as Error).message}) — dùng cấu hình mặc định để liệt kê.`)
    }
  }

  if (!isTemplate) {
    const envFile = envArg ? await resolveEnvFile(name, envArg) : ((await listEnvFiles(name))[0]?.file ?? null)
    if (envFile) await guarded(() => cfg.applyEnvFile(envFile))
    const { dropped } = cfg.checkRoles(config)
    printDroppedRoles({ droppedRoles: dropped })
  }

  const files = await guarded(() => loaders.loadTestCases({ root, config }))
  if (!allCases(files).length) {
    console.log(
      `${isTemplate ? 'Khung mẫu' : `Dự án ${name}`} chưa có test case nào (test_cases: ${config.test_cases.join(', ')}). ` +
        `Thêm file .xlsx/.yaml/.csv vào ${rel(path.join(root, 'test-cases'))}/.`
    )
    return
  }
  printCaseTable(files)
}

// ---------------------------------------------------------------- flags

/** Cờ dòng lệnh chung của run.ts / list-cases.ts (parse tay, không thêm thư viện). */
export type Flags = {
  project?: string
  env?: string
  browser?: string
  all?: boolean
  file?: string
  case?: string
  tag?: string
  video?: string
  headed?: boolean
  workers?: string
  runId?: string
  list?: boolean
  yes?: boolean
  outputRoot?: string
  help?: boolean
}

const VALUE_FLAGS: Record<string, keyof Flags> = {
  '--project': 'project',
  '--env': 'env',
  '--browser': 'browser',
  '--file': 'file',
  '--case': 'case',
  '--tag': 'tag',
  '--video': 'video',
  '--workers': 'workers',
  '--run-id': 'runId',
  '--output-root': 'outputRoot'
}

const BOOL_FLAGS: Record<string, keyof Flags> = {
  '--all': 'all',
  '--headed': 'headed',
  '--list': 'list',
  '--yes': 'yes',
  '-y': 'yes',
  '--help': 'help',
  '-h': 'help'
}

/** Hỗ trợ `--key value` và `--key=value`; cờ lạ → lỗi kèm gợi ý --help. */
export function parseArgs(argv: readonly string[]): Flags {
  const flags: Flags = {}
  const set = (key: keyof Flags, value: string | boolean) => {
    ;(flags as Record<string, string | boolean>)[key] = value
  }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]
    if (raw === '--') continue
    const eq = raw.indexOf('=')
    const name = eq > 0 ? raw.slice(0, eq) : raw
    const inline = eq > 0 ? raw.slice(eq + 1) : undefined
    if (BOOL_FLAGS[name]) {
      if (inline !== undefined) fail(`Cờ ${name} không nhận giá trị.`)
      set(BOOL_FLAGS[name], true)
      continue
    }
    const key = VALUE_FLAGS[name]
    if (!key) fail(`Không hiểu tham số "${raw}". Xem hướng dẫn: --help`)
    let value = inline
    if (value === undefined) {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('-')) {
        value = next
        i++
      } else if (key === 'video') {
        value = 'on' // `--video` không kèm giá trị = bật
      } else {
        fail(`Cờ ${name} cần giá trị, vd: ${name} <giá trị>`)
      }
    }
    set(key, value)
  }
  return flags
}
