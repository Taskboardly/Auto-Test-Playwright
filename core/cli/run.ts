/**
 * Menu chạy test 1 lệnh (DESIGN §7). Gọi bởi run.sh / run.bat / run.ps1 / `npm run test`.
 *
 *   Có menu   : ./run.sh            → chọn dự án → môi trường → browser → phạm vi → tuỳ chọn → chạy
 *   Không menu: npm run test -- --project demo --case TC-001 --yes   (CI / AI)
 *
 * Luồng: chọn → resolveProject → nạp + validate test case → ghi cache .generated
 *        → in tóm tắt + lệnh tương đương → spawn Playwright → hỏi mở report / xuất evidence.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import prompts from 'prompts'
import type { BrowserName, MatrixCell, ResolvedProject, TestCase, TestCaseFile } from '../config/types'
import { cellProjectName, testTitle } from '../config/types'
import {
  BROWSERS,
  CliError,
  ROOT_DIR,
  VIDEO_MODES,
  allCases,
  allTags,
  casesByTag,
  cellNames,
  datetimeRunId,
  ensureProject,
  evidenceDir,
  exportEvidence,
  fail,
  findCase,
  findCaseFile,
  grepForCases,
  listEnvFiles,
  listProjects,
  listRunIds,
  loadCases,
  loadProject,
  onlyErrors,
  parseArgs,
  parseBrowser,
  parseVideo,
  parseWorkers,
  printDroppedRoles,
  printProjectCases,
  printValidationTable,
  rel,
  resolveEnvFile,
  validateCases,
  writeCasesCache,
  type Flags,
  type VideoFlag
} from './common'

// ---------------------------------------------------------------- prompt helpers

// E2E_PROMPTS_INJECT='["run","demo",...]' → bơm sẵn câu trả lời cho từng câu hỏi (theo thứ tự),
// dùng để kiểm chứng menu tự động khi không có terminal. Người dùng bình thường không cần biến này.
const injectedAnswers: unknown[] | null = (() => {
  const raw = process.env.E2E_PROMPTS_INJECT?.trim()
  if (!raw) return null
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('E2E_PROMPTS_INJECT phải là mảng JSON')
  prompts.inject(parsed)
  return parsed
})()

/** Còn hỏi được không: có terminal (hoặc câu trả lời bơm sẵn) và không có --yes. */
function canAsk(flags: Flags): boolean {
  return (Boolean(process.stdin.isTTY) || injectedAnswers !== null) && !flags.yes
}

/** Hỏi 1 câu bằng `prompts`; Ctrl+C → "Đã huỷ." và thoát mã 130. */
async function ask<T>(question: Omit<prompts.PromptObject<'v'>, 'name'>): Promise<T> {
  const answers = await prompts(
    { ...question, name: 'v' } as prompts.PromptObject<'v'>,
    {
      onCancel: () => {
        console.log('\nĐã huỷ.')
        process.exit(130)
      }
    }
  )
  return answers.v as T
}

async function askYesNo(message: string, initial = false): Promise<boolean> {
  return ask<boolean>({ type: 'toggle', message, initial, active: 'Có', inactive: 'Không' })
}

// ---------------------------------------------------------------- các bước chọn

async function chooseProject(flags: Flags): Promise<string> {
  if (flags.project) return ensureProject(flags.project)
  const projects = await listProjects()
  if (!projects.length) {
    fail('Chưa có dự án nào trong projects/. Copy projects/_template → projects/<tên-dự-án> rồi điền config.yaml + env/.')
  }
  if (!canAsk(flags)) {
    if (projects.length === 1) return projects[0]
    fail(`Cần chỉ định --project <tên>. Dự án hiện có: ${projects.join(', ')}.`)
  }
  return ask<string>({
    type: 'select',
    message: 'Dự án',
    choices: projects.map((p) => ({ title: p, value: p, description: `projects/${p}` }))
  })
}

async function chooseEnv(project: string, flags: Flags): Promise<string | null> {
  if (flags.env) return resolveEnvFile(project, flags.env)
  // Biến shell E2E_ENV_FILE (đặt sẵn trong terminal / CI) → dùng luôn, không hỏi.
  const fromShell = process.env.E2E_ENV_FILE?.trim()
  if (fromShell) return resolveEnvFile(project, fromShell)
  const envs = await listEnvFiles(project)
  if (!envs.length) {
    console.log(`⚠️ Dự án ${project} chưa có file env/*.env — chỉ dùng biến shell + mặc định trong config.yaml.`)
    console.log(`   (Copy projects/${project}/env/.env.example → env/dev.env rồi điền E2E_BASE_URL, tài khoản...)`)
    return null
  }
  if (!canAsk(flags)) {
    if (envs.length === 1) return envs[0].file
    fail(`Cần chỉ định --env <tên>. Môi trường hiện có: ${envs.map((e) => e.name).join(', ')}.`)
  }
  return ask<string>({
    type: 'select',
    message: 'Môi trường (env file)',
    choices: envs.map((e) => ({ title: e.name, value: e.file, description: rel(e.file) }))
  })
}

async function chooseBrowser(resolved: ResolvedProject, flags: Flags): Promise<BrowserName> {
  if (flags.browser) return parseBrowser(flags.browser)
  const current = resolved.config.browser
  if (!canAsk(flags)) return current
  const idx = Math.max(0, BROWSERS.indexOf(current))
  return ask<BrowserName>({
    type: 'select',
    message: 'Browser',
    initial: idx,
    choices: BROWSERS.map((b) => ({ title: b === current ? `${b} (theo config)` : b, value: b }))
  })
}

type Scope = {
  kind: 'all' | 'file' | 'case' | 'tag'
  /** Dòng hiện trong tóm tắt. */
  label: string
  cases: TestCase[]
  /** Regex cho `--grep`; undefined = chạy tất cả. */
  grep?: string
}

async function chooseScope(files: TestCaseFile[], flags: Flags): Promise<Scope> {
  const cases = allCases(files)
  const given = [flags.all && '--all', flags.file && '--file', flags.case && '--case', flags.tag && '--tag'].filter(Boolean)
  if (given.length > 1) fail(`Chỉ chọn 1 phạm vi: ${given.join(', ')}.`)

  if (flags.file) {
    const f = findCaseFile(files, flags.file)
    if (!f) fail(`Không có file test case "${flags.file}". File hiện có: ${files.map((x) => rel(x.file)).join(', ')}.`)
    return { kind: 'file', label: `File ${rel(f.file)}`, cases: f.cases, grep: grepForCases(f.cases) }
  }
  if (flags.case) {
    const c = findCase(files, flags.case)
    if (!c) {
      const key = flags.case.toLowerCase()
      const similar = cases.filter((x) => x.id.toLowerCase().includes(key)).map((x) => x.id)
      fail(
        `Không có case "${flags.case}".` +
          (similar.length ? ` Gần giống: ${similar.slice(0, 10).join(', ')}.` : ` Xem danh sách: --list --project <tên>.`)
      )
    }
    return { kind: 'case', label: `1 case — ${testTitle(c)}`, cases: [c], grep: grepForCases([c]) }
  }
  if (flags.tag) {
    const list = casesByTag(files, flags.tag)
    if (!list.length) fail(`Không có case nào mang tag "${flags.tag}". Tag hiện có: ${allTags(files).join(', ') || '(không có)'}.`)
    return { kind: 'tag', label: `Tag "${flags.tag}"`, cases: list, grep: grepForCases(list) }
  }
  if (flags.all || !canAsk(flags)) return { kind: 'all', label: 'Tất cả', cases }

  const tags = allTags(files)
  const kind = await ask<Scope['kind']>({
    type: 'select',
    message: 'Phạm vi chạy',
    choices: [
      { title: `Tất cả (${cases.length} case)`, value: 'all' },
      { title: `Theo file test case (${files.length} file)`, value: 'file' },
      { title: '1 case (gõ để tìm theo mã / tên)', value: 'case' },
      { title: tags.length ? `Theo tag (${tags.length} tag)` : 'Theo tag (chưa có tag nào)', value: 'tag', disabled: !tags.length }
    ]
  })
  if (kind === 'all') return { kind, label: 'Tất cả', cases }
  if (kind === 'file') {
    const file = await ask<string>({
      type: 'select',
      message: 'File test case',
      choices: files.map((f) => ({ title: rel(f.file), value: f.file, description: `${f.cases.length} case` }))
    })
    const f = files.find((x) => x.file === file)!
    return { kind, label: `File ${rel(f.file)}`, cases: f.cases, grep: grepForCases(f.cases) }
  }
  if (kind === 'case') {
    const id = await ask<string>({
      type: 'autocomplete',
      message: 'Chọn case (gõ để lọc, ↑↓ chọn, Enter xác nhận)',
      limit: 12,
      choices: cases.map((c) => ({ title: `${c.id} — ${c.name}`, value: c.id, description: c.screen })),
      suggest: (input: string, choices: prompts.Choice[]) =>
        Promise.resolve(choices.filter((ch) => ch.title.toLowerCase().includes(String(input).toLowerCase())))
    })
    const c = findCase(files, id)
    if (!c) fail(`Không có case "${id}".`)
    return { kind, label: `1 case — ${testTitle(c)}`, cases: [c], grep: grepForCases([c]) }
  }
  const tag = await ask<string>({ type: 'select', message: 'Tag', choices: tags.map((t) => ({ title: t, value: t })) })
  const list = casesByTag(files, tag)
  return { kind, label: `Tag "${tag}"`, cases: list, grep: grepForCases(list) }
}

type RunOptions = {
  /** undefined = theo config. */
  video?: VideoFlag
  headed: boolean
  /** undefined = theo config. */
  workers?: number
  /** Run-id người dùng tự đặt (flag / menu / biến shell E2E_RUN_ID). */
  runId?: string
  /** Cell ma trận sẽ chạy; `narrowed` = người dùng chọn bớt → truyền --project. */
  cells: MatrixCell[]
  narrowed: boolean
}

async function chooseOptions(resolved: ResolvedProject, flags: Flags): Promise<RunOptions> {
  const cfg = resolved.config
  const opts: RunOptions = {
    video: flags.video !== undefined ? parseVideo(flags.video) : undefined,
    headed: Boolean(flags.headed),
    workers: flags.workers !== undefined ? parseWorkers(flags.workers) : undefined,
    runId: flags.runId?.trim() || undefined,
    cells: resolved.cells,
    narrowed: false
  }
  if (!canAsk(flags)) return opts

  if (flags.video === undefined) {
    const v = await ask<string>({
      type: 'select',
      message: 'Quay video',
      choices: [
        { title: `Theo config (${cfg.evidence.video})`, value: '' },
        { title: 'on — quay mọi case (có con trỏ chuột + thanh mô tả, chạy chậm hơn)', value: 'on' },
        { title: 'off — không quay', value: 'off' },
        { title: 'retain-on-failure — chỉ giữ video case LỖI', value: 'retain-on-failure' }
      ]
    })
    opts.video = v ? (v as VideoFlag) : undefined
  }
  if (!flags.headed) opts.headed = await askYesNo('Hiện trình duyệt khi chạy (headed)?', false)
  if (flags.workers === undefined) {
    const n = await ask<number | ''>({
      type: 'number',
      message: `Số worker chạy song song (theo config: ${cfg.workers})`,
      initial: cfg.workers,
      min: 1
    })
    if (typeof n === 'number' && n >= 1 && n !== cfg.workers) opts.workers = n
  }
  if (flags.runId === undefined) {
    const id = await ask<string>({
      type: 'text',
      message: 'Run-id (Enter = tự đặt)',
      initial: '',
      validate: (v: string) => !v.trim() || /^[A-Za-z0-9._-]+$/.test(v.trim()) || 'Chỉ dùng chữ, số, dấu - _ . (là tên thư mục)'
    })
    opts.runId = id?.trim() || undefined
  }
  if (resolved.cells.length > 1) {
    const chosen = await ask<string[]>({
      type: 'multiselect',
      message: `Cell ma trận (role × viewport × zoom) — mặc định chạy tất cả ${resolved.cells.length} cell`,
      instructions: false,
      hint: 'Space: chọn/bỏ · A: tất cả · Enter: xác nhận',
      min: 1,
      choices: resolved.cells.map((c) => ({ title: cellProjectName(c), value: cellProjectName(c), selected: true }))
    })
    const set = new Set(chosen ?? [])
    const cells = resolved.cells.filter((c) => set.has(cellProjectName(c)))
    if (cells.length && cells.length < resolved.cells.length) {
      opts.cells = cells
      opts.narrowed = true
    }
  }
  return opts
}

// ---------------------------------------------------------------- kế hoạch chạy

type Plan = {
  project: string
  resolved: ResolvedProject
  envFile: string | null
  browser: BrowserName
  scope: Scope
  opts: RunOptions
  totalCases: number
  /** undefined = để playwright.config tự suy (mode ticket). */
  runId?: string
  runIdNote: string
  outputRoot: string
  /** Ghi chú khi CLI tự đổi outputRoot vì có lần chạy khác đang dùng cùng thư mục. */
  outputRootNote: string
  reportDir: string
  cacheFile: string
  /** Biến env đặt thêm cho Playwright (chỉ những biến CLI quyết định). */
  envPairs: [string, string][]
  /** Tham số sau `playwright` (bắt đầu bằng `test`). */
  args: string[]
}

function buildPlan(input: {
  project: string
  resolved: ResolvedProject
  envFile: string | null
  browser: BrowserName
  scope: Scope
  opts: RunOptions
  totalCases: number
  cacheFile: string
  flags: Flags
}): Plan {
  const { project, resolved, envFile, browser, scope, opts, flags } = input

  // Run-id: E2E_RUN_ID luôn thắng; datetime → CLI sinh sẵn để biết thư mục evidence; ticket → để config tự suy.
  let runId: string | undefined
  let runIdNote: string
  const explicit = opts.runId || process.env.E2E_RUN_ID?.trim()
  if (explicit) {
    runId = explicit
    runIdNote = 'tự đặt — không xoá evidence cũ'
  } else if (resolved.config.run_id.mode === 'datetime') {
    runId = datetimeRunId()
    runIdNote = 'tự sinh theo ngày giờ'
  } else {
    runIdNote = 'mode ticket: lấy mã ticket trong lệnh, không có → "local" — xoá evidence cũ cùng tên'
  }

  // Chạy song song: một lần chạy khác (tiến trình còn sống) đang dùng cùng thư mục output
  // → Playwright của lần này sẽ xoá test-results/ của lần kia (mất video/trace) → tự tách ra .runs/<run-id>.
  let outputRoot = flags.outputRoot?.trim() || process.env.E2E_OUTPUT_ROOT?.trim() || '.'
  let outputRootNote = ''
  const busy = activeRunLocks().find((lock) => path.resolve(ROOT_DIR, lock.outputRoot) === path.resolve(ROOT_DIR, outputRoot))
  if (busy) {
    const wanted = outputRoot
    outputRoot = path.join('.runs', (runId ?? `${project}-${process.pid}`).replace(/[^A-Za-z0-9_.-]+/g, '_'))
    outputRootNote =
      `⚠ Lần chạy khác (pid ${busy.pid}, dự án ${busy.project}) đang dùng ${wanted === '.' ? 'gốc repo' : wanted} ` +
      `→ tự đặt E2E_OUTPUT_ROOT=${outputRoot} để 2 lần chạy không xoá test-results/ của nhau.`
  }
  const reportDir = path.resolve(ROOT_DIR, outputRoot, 'playwright-report')

  const envPairs: [string, string][] = [
    ['E2E_PROJECT', project],
    ...(envFile ? ([['E2E_ENV_FILE', envFile]] as [string, string][]) : []),
    ['E2E_BROWSER', browser]
  ]
  if (opts.video) envPairs.push(['E2E_VIDEO', opts.video])
  if (opts.workers) envPairs.push(['E2E_WORKERS', String(opts.workers)])
  if (runId) envPairs.push(['E2E_RUN_ID', runId])
  if (!runId && resolved.config.run_id.mode === 'ticket') {
    // Mode ticket: mã ticket nằm trong tên file test case (vd ABC-DEV-12_cases.xlsx) → đưa cho
    // playwright.config quét (resolveRunId đọc E2E_TEST_FILE), không thấy → "local".
    const sources = [...new Set(scope.cases.map((c) => path.basename(c.source.file)))]
    if (sources.length) envPairs.push(['E2E_TEST_FILE', sources.join(' ')])
  }
  if (flags.outputRoot?.trim() || busy) envPairs.push(['E2E_OUTPUT_ROOT', outputRoot])

  const args = ['test']
  if (scope.grep) args.push('--grep', scope.grep)
  if (opts.narrowed) for (const c of opts.cells) args.push(`--project=${cellProjectName(c)}`)
  if (opts.headed) args.push('--headed')
  if (opts.workers) args.push(`--workers=${opts.workers}`)

  return { ...input, runId, runIdNote, outputRoot, outputRootNote, reportDir, envPairs, args }
}

// ---------------------------------------------------------------- khoá thư mục output (chạy song song)

/** Mỗi lần CLI chạy Playwright ghi 1 file khoá {pid, outputRoot, project}; xoá khi xong. */
const RUN_LOCK_DIR = path.join(ROOT_DIR, '.generated', 'run-locks')

type RunLock = { pid: number; outputRoot: string; project: string; startedAt: string }

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Khoá của các lần chạy KHÁC còn sống; khoá mồ côi (tiến trình đã chết / Ctrl+C) thì dọn luôn. */
function activeRunLocks(): RunLock[] {
  if (!fs.existsSync(RUN_LOCK_DIR)) return []
  const locks: RunLock[] = []
  for (const name of fs.readdirSync(RUN_LOCK_DIR)) {
    const file = path.join(RUN_LOCK_DIR, name)
    try {
      const lock = JSON.parse(fs.readFileSync(file, 'utf8')) as RunLock
      if (lock.pid === process.pid) continue
      if (Number.isInteger(lock.pid) && pidAlive(lock.pid)) locks.push(lock)
      else fs.rmSync(file, { force: true })
    } catch {
      fs.rmSync(file, { force: true })
    }
  }
  return locks
}

function writeRunLock(plan: Plan): () => void {
  const file = path.join(RUN_LOCK_DIR, `${process.pid}.json`)
  try {
    fs.mkdirSync(RUN_LOCK_DIR, { recursive: true })
    const lock: RunLock = { pid: process.pid, outputRoot: plan.outputRoot, project: plan.project, startedAt: new Date().toISOString() }
    fs.writeFileSync(file, JSON.stringify(lock))
  } catch {
    // khoá là phụ — không chặn chạy
  }
  return () => fs.rmSync(file, { force: true })
}

/** Quote tham số để dán lại vào shell (bash/zsh; Windows dùng dấu nháy kép). */
function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:=@%+,-]+$/.test(value)) return value
  return process.platform === 'win32' ? `"${value.replace(/"/g, '\\"')}"` : `'${value.replace(/'/g, `'\\''`)}'`
}

/** Lệnh Playwright tương đương (dán lại chạy được, không cần menu). */
function equivalentCommand(plan: Plan): string {
  const assigns = plan.envPairs.map(([k, v]) => `${k}=${shellQuote(v)}`)
  const pw = ['playwright', ...plan.args].map(shellQuote).join(' ')
  if (process.platform === 'win32') return ['npx', 'cross-env', ...assigns, pw].join(' ')
  return [...assigns, 'npx', pw].join(' ')
}

function printSummary(plan: Plan): void {
  const { resolved, scope, opts } = plan
  const cfg = resolved.config
  const line = '─'.repeat(64)
  const row = (label: string, value: string) => console.log(` ${label.padEnd(13)}: ${value}`)
  console.log('')
  console.log(line)
  console.log(' TÓM TẮT LẦN CHẠY')
  console.log(line)
  row('Dự án', cfg.display_name && cfg.display_name !== cfg.name ? `${plan.project} — ${cfg.display_name}` : plan.project)
  row('Môi trường', plan.envFile ? `${rel(plan.envFile)}  (E2E_BASE_URL = ${resolved.baseUrl})` : `(không có env file)  E2E_BASE_URL = ${resolved.baseUrl}`)
  row('Browser', plan.browser)
  row('Phạm vi', scope.label)
  row('Số case', `${scope.cases.length} / ${plan.totalCases}` + (scope.cases.some((c) => c.skipReason.trim()) ? ` (${scope.cases.filter((c) => c.skipReason.trim()).length} bỏ qua)` : ''))
  const allCells = cellNames(resolved.cells)
  row('Cell ma trận', allCells.length ? `${opts.narrowed ? `${opts.cells.length}/${allCells.length}` : allCells.length} — ${cellNames(opts.cells).join(', ')}` : '(không có cell — kiểm tra roles/viewport trong config)')
  row('Run-id', plan.runId ? `${plan.runId} (${plan.runIdNote})` : `(${plan.runIdNote})`)
  row('Video', opts.video ?? `theo config (${cfg.evidence.video})`)
  row('Headed', opts.headed ? 'có' : 'không')
  row('Workers', opts.workers ? String(opts.workers) : `theo config (${cfg.workers})`)
  row('Evidence', `${rel(evidenceDir(plan.project, plan.runId ?? '<run-id>'))}/`)
  row('Report', rel(path.join(plan.reportDir, 'index.html')))
  if (plan.outputRootNote) console.log(` ${plan.outputRootNote}`)
  row('Cache case', rel(plan.cacheFile))
  console.log(line)
  console.log(' Lệnh tương đương (dán lại chạy không cần menu):')
  console.log(`   ${equivalentCommand(plan)}`)
  console.log(line)
}

// ---------------------------------------------------------------- chạy Playwright

/**
 * Chạy Playwright bằng chính node hiện tại + cli.js của @playwright/test (như
 * scripts/archive-playwright-test.js cũ): không qua shell nên regex --grep /
 * khoảng trắng / tiếng Việt truyền nguyên vẹn trên mọi OS.
 */
function playwrightCli(): string {
  return require.resolve('@playwright/test/cli')
}

function spawnPlaywright(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const child = spawn(process.execPath, [playwrightCli(), ...args], { cwd: ROOT_DIR, env, stdio: 'inherit' })
  // Ctrl+C: để tiến trình con nhận tín hiệu, tự dừng và ghi report; cha chờ rồi thoát theo mã của con.
  const ignoreSigint = () => {}
  process.on('SIGINT', ignoreSigint)
  return new Promise<number>((resolve) => {
    child.on('error', (err) => {
      console.error(`❌ Không chạy được Playwright: ${err.message}`)
      resolve(1)
    })
    child.on('close', (code, signal) => resolve(code ?? (signal ? 130 : 1)))
  }).finally(() => process.off('SIGINT', ignoreSigint))
}

async function runPlaywright(plan: Plan): Promise<number> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const [k, v] of plan.envPairs) env[k] = v
  if (!plan.envFile) delete env.E2E_ENV_FILE
  console.log('')
  console.log('▶ Đang chạy Playwright… (Ctrl+C để dừng)')
  console.log('')
  const releaseLock = writeRunLock(plan)
  try {
    return await spawnPlaywright(plan.args, env)
  } finally {
    releaseLock()
  }
}

async function showReport(reportDir: string): Promise<void> {
  if (!fs.existsSync(path.join(reportDir, 'index.html'))) {
    console.log(`Chưa có report tại ${rel(reportDir)}/index.html.`)
    return
  }
  console.log('Đang mở report trong trình duyệt… (Ctrl+C để đóng và quay lại)')
  await spawnPlaywright(['show-report', reportDir], process.env)
}

/** Xuất evidence gửi khách (zip + docx) qua core/export/export.ts rồi in đường dẫn zip. */
async function exportRun(project: string, runId: string): Promise<void> {
  console.log(`📦 Đang xuất dự án "${project}", run "${runId}"…`)
  const zip = await exportEvidence(project, runId)
  console.log(`✅ Đã xuất: ${rel(zip)}`)
}

async function afterRun(plan: Plan, code: number, flags: Flags): Promise<void> {
  const runId = plan.runId ?? listRunIds(plan.project)[0]
  console.log('')
  console.log(
    code === 0
      ? '✅ Chạy xong — mã thoát 0 (không có case LỖI).'
      : `❌ Chạy xong — mã thoát ${code} (có case LỖI, bị dừng giữa chừng, hoặc lỗi cấu hình — xem log phía trên).`
  )
  if (runId) console.log(`   Evidence : ${rel(evidenceDir(plan.project, runId))}/`)
  console.log(`   Report   : ${rel(path.join(plan.reportDir, 'index.html'))}`)
  console.log(`   Mở lại   : npx playwright show-report ${shellQuote(rel(plan.reportDir))}`)
  if (runId) console.log(`   Xuất zip : npm run export -- --project ${plan.project} --run ${shellQuote(runId)}`)
  if (!canAsk(flags)) return
  if (await askYesNo('Mở report trong trình duyệt?', false)) await showReport(plan.reportDir)
  if (runId && (await askYesNo('Xuất evidence gửi khách (zip + docx)?', false))) {
    await exportRun(plan.project, runId)
  }
}

// ---------------------------------------------------------------- các lệnh

async function runCommand(flags: Flags): Promise<void> {
  const project = await chooseProject(flags)
  const envFile = await chooseEnv(project, flags)
  const resolved = await loadProject(project, envFile)
  printDroppedRoles(resolved)
  const browser = await chooseBrowser(resolved, flags)

  const files = await loadCases(resolved)
  const totalCases = allCases(files).length
  if (!totalCases) {
    fail(
      `Dự án ${project} chưa có test case nào (test_cases: ${resolved.config.test_cases.join(', ')}). ` +
        `Thêm file .xlsx/.yaml/.csv vào projects/${project}/test-cases/.`
    )
  }
  const issues = await validateCases(resolved, files)
  printValidationTable(issues)
  if (onlyErrors(issues).length) fail('Không chạy vì file test case có lỗi (bảng trên).')

  const scope = await chooseScope(files, flags)
  const opts = await chooseOptions(resolved, flags)
  const cacheFile = await writeCasesCache(resolved, files)
  const plan = buildPlan({ project, resolved, envFile, browser, scope, opts, totalCases, cacheFile, flags })
  printSummary(plan)

  if (canAsk(flags) && !(await askYesNo('Bắt đầu chạy?', true))) {
    console.log('Đã huỷ. Lệnh tương đương ở trên có thể dán lại để chạy sau.')
    return
  }
  const code = await runPlaywright(plan)
  await afterRun(plan, code, flags)
  process.exitCode = code
}

async function listCommand(flags: Flags): Promise<void> {
  // --project gõ tay đi thẳng vào printProjectCases (cho phép xem cả _template); menu chỉ hiện dự án thật.
  const project = flags.project ?? (await chooseProject(flags))
  await printProjectCases(project, flags.env)
}

async function exportCommand(flags: Flags): Promise<void> {
  const project = await chooseProject(flags)
  const runIds = listRunIds(project)
  if (!runIds.length) fail(`Dự án ${project} chưa có lần chạy nào (không có thư mục evidence/${project}/<run-id>/).`)
  let runId = flags.runId?.trim()
  if (!runId) {
    runId = canAsk(flags)
      ? await ask<string>({
          type: 'select',
          message: 'Chọn lần chạy (mới nhất ở trên)',
          choices: runIds.slice(0, 30).map((r) => ({ title: r, value: r }))
        })
      : runIds[0]
  }
  await exportRun(project, runId)
}

function printHelp(): void {
  console.log(`E2E Auto Test — chạy test bằng menu, không cần nhớ lệnh

Cách dùng:
  ./run.sh                         Mở menu (Linux/macOS)   |   run.bat / run.ps1 (Windows)
  npm run test -- [tuỳ chọn]       Chạy không menu (CI / AI); thiếu gì sẽ hỏi nếu còn terminal

Tuỳ chọn:
  --project <tên>       Dự án = thư mục projects/<tên>
  --env <tên>           Môi trường = file projects/<tên>/env/<tên>.env
  --browser <tên>       ${BROWSERS.join(' | ')}  (mặc định theo config.yaml)
  --all                 Chạy tất cả case
  --file <file>         Chạy các case trong 1 file test case (vd cases.xlsx)
  --case <Mã case>      Chạy 1 case (vd TC-001)
  --tag <tag>           Chạy các case có tag (vd smoke)
  --video <mode>        ${VIDEO_MODES.join(' | ')}  (mặc định theo config; --video = on)
  --headed              Hiện trình duyệt khi chạy
  --workers <n>         Số case chạy song song
  --run-id <tên>        Tự đặt tên lần chạy (mặc định tự sinh YYYY-MM-DD_HH-mm-ss)
  --output-root <dir>   Thư mục chứa playwright-report/ + test-results/. CHẠY SONG SONG 2 terminal phải đặt
                        khác nhau (vd .runs/a, .runs/b) — không đặt thì menu tự tách .runs/<run-id> khi
                        phát hiện lần chạy khác đang dùng cùng thư mục
  --list                Chỉ in danh sách case (ID | màn | tên | role | viewports | zooms | tags | bỏ qua)
  --yes, -y             Không hỏi gì: chạy ngay, không mở report
  --help, -h            Hướng dẫn này

Ví dụ:
  npm run test -- --project demo --case TC-001
  npm run test -- --project demo --env staging --tag smoke --video on --yes
  npm run test -- --project demo --list
  npm run list -- --project demo
  npm run export -- --project demo --run 2026-09-20_10-00-00

Sau khi chạy: report ở playwright-report/index.html, evidence ở evidence/<dự án>/<run-id>/.`)
}

export async function main(argv: readonly string[]): Promise<void> {
  const flags = parseArgs(argv)
  if (flags.help) return printHelp()
  if (flags.list) return listCommand(flags)

  const hasRunFlags = Boolean(flags.project || flags.all || flags.file || flags.case || flags.tag)
  if (!hasRunFlags && canAsk(flags)) {
    const action = await ask<'run' | 'list' | 'export' | 'quit'>({
      type: 'select',
      message: 'Bạn muốn làm gì?',
      choices: [
        { title: 'Chạy test', value: 'run' },
        { title: 'Xem danh sách case', value: 'list' },
        { title: 'Xuất evidence gửi khách (zip + docx)', value: 'export' },
        { title: 'Thoát', value: 'quit' }
      ]
    })
    if (action === 'quit') return
    if (action === 'list') return listCommand(flags)
    if (action === 'export') return exportCommand(flags)
  }
  await runCommand(flags)
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // E2E_DEBUG=1 → in cả stack để dev truy lỗi
    if (error instanceof CliError && !process.env.E2E_DEBUG) {
      console.error(`❌ ${error.message}`)
      process.exit(1)
    }
    console.error(error)
    process.exit(1)
  })
}
