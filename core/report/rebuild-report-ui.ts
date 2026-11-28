// Port từ bộ cũ scripts/rebuild-report-ui.js — hành vi giữ nguyên (chuyển sang TS tối thiểu, chạy bằng tsx)
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { buildReportData, mergeRepeatedSteps, reportProjectLabels, splitTitle } from './report-data'
import type { ReportAttachment, ReportData, ReportTest, ReportTestStatus } from './report-data'
import { writeReportPage } from './report-ui'
import { EXPECTED_ANNOTATION, SOURCE_ANNOTATION, URL_ANNOTATION, parseSourceAnnotation } from './case-report'
import { REPORT_HISTORY_DIR } from './report-history'

/**
 * Dựng lại index.html theo template hiện tại của core/report-ui/ cho các report
 * ĐÃ CHẠY, không cần chạy lại test. Dùng mỗi khi sửa template report.
 *
 *   npm run report:rebuild                            # mọi run trong playwright-report-history/<project>/
 *   npm run report:rebuild -- demo/2026-09-20_10-00-00 # chỉ vài run (<project>/<runId>)
 *   npm run report:rebuild -- ABC_DEV-19              # runId không kèm project: tìm trong mọi project
 *
 * Nguồn dữ liệu đọc từ chính index.html đang có:
 * - Giao diện mới: lấy lại `window.__REPORT_DATA` rồi ráp vào template mới.
 * - Report gốc của Playwright (run trước khi có giao diện mới): giải nén bản
 *   zip nhúng trong trang rồi dựng dữ liệu giống core/reporters/case-summary.reporter.ts.
 */

// core/report/ -> gốc repo
const ROOT = path.resolve(__dirname, '..', '..')
const HISTORY_DIR = path.join(ROOT, REPORT_HISTORY_DIR)

/** Một run trong history: playwright-report-history/<project>/<runId>. */
type HistoryRun = {
  project: string
  runId: string
  dir: string
  /** Chuỗi in ra console: `<project>/<runId>` (hoặc chỉ `<runId>` với folder layout cũ). */
  label: string
}

function isDirectory(dir: string): boolean {
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory()
}

function subDirectories(dir: string): string[] {
  return isDirectory(dir)
    ? fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isDirectory())
    : []
}

function runOf(project: string, runId: string): HistoryRun {
  return {
    project,
    runId,
    dir: path.join(HISTORY_DIR, project, runId),
    label: project ? `${project}/${runId}` : runId
  }
}

/**
 * Mọi run có trong history. Folder cấp 1 chứa sẵn index.html là run của layout
 * cũ (không có cấp project) — vẫn dựng lại được.
 */
function listAllRuns(): HistoryRun[] {
  const runs: HistoryRun[] = []
  for (const project of subDirectories(HISTORY_DIR)) {
    if (fs.existsSync(path.join(HISTORY_DIR, project, 'index.html'))) {
      runs.push(runOf('', project))
      continue
    }
    for (const runId of subDirectories(path.join(HISTORY_DIR, project))) {
      runs.push(runOf(project, runId))
    }
  }
  return runs
}

/** `<project>/<runId>` -> đúng run đó; chỉ `<runId>` -> mọi project có run đó (không có -> báo thiếu). */
function findRuns(wanted: readonly string[]): HistoryRun[] {
  const all = listAllRuns()
  const runs: HistoryRun[] = []
  for (const arg of wanted) {
    const normalized = arg.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const slash = normalized.indexOf('/')
    if (slash >= 0) {
      runs.push(runOf(normalized.slice(0, slash), normalized.slice(slash + 1)))
      continue
    }
    const matched = all.filter((run) => run.runId === normalized)
    runs.push(...(matched.length ? matched : [runOf('', normalized)]))
  }
  return runs
}

/** Kiểu lỏng cho JSON trong report gốc của Playwright (chỉ đọc vài field). */
type RawAnnotation = { type: string; description?: string }
type RawStep = { title: string; duration: number; error?: unknown; attachments?: unknown[]; steps: RawStep[] }
type RawAttachment = { name: string; contentType: string; path?: string; body?: string }
type RawResult = {
  duration: number
  startTime?: string
  workerIndex?: number
  annotations?: RawAnnotation[]
  errors?: { message?: string }[]
  attachments?: RawAttachment[]
  steps?: RawStep[]
}
type RawTest = {
  testId: string
  title: string
  projectName?: string
  location: { line: number }
  path?: string[]
  outcome: string
  duration: number
  annotations: RawAnnotation[]
  results: RawResult[]
}
type RawFile = { fileName: string; tests: RawTest[] }
type RawSummary = { startTime: number; duration: number; metadata?: { actualWorkers?: number } }

function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b?\[[0-9;]*m/g, '')
}

function extensionFor(contentType: string): string {
  const map: Record<string, string> = {
    'text/plain': '.txt',
    'text/markdown': '.md',
    'text/html': '.html',
    'text/csv': '.csv',
    'application/json': '.json'
  }
  return map[contentType.split(';')[0].trim()] || '.txt'
}

/** Report đã là giao diện mới: lấy lại dữ liệu đã nhúng. */
function readNewReportData(html: string): ReportData | null {
  const marker = 'window.__REPORT_DATA = '
  const start = html.indexOf(marker)
  if (start < 0) {
    return null
  }
  // JSON được nhúng đã escape mọi "<" nên "</script>" đầu tiên là điểm kết thúc.
  const end = html.indexOf('</script>', start)
  return JSON.parse(html.slice(start + marker.length, end)) as ReportData
}

/**
 * Report gốc gộp message + code frame + dòng "at ..." vào 1 chuỗi. Tách lại
 * thành 2 phần như TestError.message / TestError.snippet mà reporter dùng.
 */
function splitErrorMessage(raw: string): { message: string; frame: string } {
  const lines = stripAnsi(raw).split('\n')
  const frameStart = lines.findIndex(
    (line, index) => index > 0 && lines[index - 1] === '' && /^\s*>?\s*\d+ \|/.test(line)
  )
  if (frameStart < 0) {
    return { message: lines.join('\n'), frame: '' }
  }
  return {
    message: lines.slice(0, frameStart).join('\n').trimEnd(),
    frame: lines.slice(frameStart).join('\n')
  }
}

function annotationOf(annotations: RawAnnotation[] | undefined, type: string): string | undefined {
  return (annotations || []).find((annotation) => annotation.type === type)?.description
}

/** Report gốc của Playwright: dữ liệu nằm trong file zip base64 nhúng trong trang. */
function readPlaywrightReport(html: string, runId: string, reportDir: string): ReportData | null {
  const match = html.match(/playwrightReportBase64">data:application\/zip;base64,([^<]+)</)
  if (!match) {
    return null
  }
  const zip = new AdmZip(Buffer.from(match[1], 'base64'))
  const summary = JSON.parse(zip.readAsText('report.json')) as RawSummary
  const dataDir = path.join(reportDir, 'data')
  const tests: ReportTest[] = []

  for (const entry of zip.getEntries()) {
    if (entry.entryName === 'report.json') {
      continue
    }
    const file = JSON.parse(zip.readAsText(entry)) as RawFile
    for (const test of file.tests) {
      const result: RawResult | undefined = test.results[test.results.length - 1]
      const { code, screen, name } = splitTitle(test.title)
      const status: ReportTestStatus =
        test.outcome === 'unexpected' ? 'failed' : test.outcome === 'skipped' ? 'skipped' : 'passed'
      const annotations = result?.annotations ?? test.annotations
      const rawError = result?.errors?.[0]?.message || ''
      const { message, frame } = splitErrorMessage(rawError)
      // Case keyword-driven: file test case thật nằm trong annotation `source` (như reporter).
      const source = parseSourceAnnotation(annotationOf(annotations, SOURCE_ANNOTATION)) ?? {
        file: file.fileName,
        line: test.location.line
      }

      const attachments: ReportAttachment[] = (result?.attachments || []).map((attachment) => {
        if (attachment.path) {
          return { name: attachment.name, type: attachment.contentType, path: attachment.path }
        }
        if (attachment.body === undefined) {
          return { name: attachment.name, type: attachment.contentType }
        }
        // Attachment text được report gốc nhúng thẳng -> ghi ra data/ như reporter.
        const content = Buffer.from(attachment.body)
        const fileName =
          crypto.createHash('sha1').update(content).digest('hex') + extensionFor(attachment.contentType)
        fs.mkdirSync(dataDir, { recursive: true })
        fs.writeFileSync(path.join(dataDir, fileName), content)
        return { name: attachment.name, type: attachment.contentType, path: `data/${fileName}` }
      })

      tests.push({
        id: test.testId,
        code,
        screen,
        name,
        title: test.title,
        file: source.file,
        project: test.projectName || '',
        line: source.line,
        suite: test.path?.length ? test.path[test.path.length - 1] : '',
        status,
        duration: result?.duration ?? test.duration,
        start: result?.startTime || new Date(summary.startTime).toISOString(),
        worker: result?.workerIndex ?? 0,
        url: annotationOf(annotations, URL_ANNOTATION) || '',
        error: message
          ? {
              message: message.split('\n\n')[0].trim(),
              full: message.split(/\nCall log:/)[0].trimEnd(),
              frame
            }
          : undefined,
        expectedBySpec: annotationOf(annotations, EXPECTED_ANNOTATION) || undefined,
        steps: mergeRepeatedSteps(
          (result?.steps || []).map((step) => ({
            t: step.title,
            d: step.duration,
            s: step.error ? ('f' as const) : ('p' as const),
            n: 0,
            a: step.attachments?.length ?? 0,
            k: step.steps.length,
            kf: step.steps.filter((child) => child.error).length
          }))
        ),
        attachments
      })
    }
  }

  return buildReportData({
    runId,
    startTime: summary.startTime,
    duration: summary.duration,
    workers: summary.metadata?.actualWorkers ?? 1,
    projects: reportProjectLabels(tests.map((test) => test.project)),
    tests
  })
}

function main(): void {
  const wanted = process.argv.slice(2)
  const runs = wanted.length ? findRuns(wanted) : listAllRuns()

  let failed = 0
  for (const { runId, dir: reportDir, label } of runs) {
    const indexFile = path.join(reportDir, 'index.html')
    if (!fs.existsSync(indexFile)) {
      console.warn(`⚠️ ${label}: không có index.html, bỏ qua`)
      failed += 1
      continue
    }
    try {
      const html = fs.readFileSync(indexFile, 'utf8')
      const newData = readNewReportData(html)
      const data = newData
        ? { ...newData, meta: { ...newData.meta, runId } }
        : readPlaywrightReport(html, runId, reportDir)
      if (!data) {
        console.warn(`⚠️ ${label}: không đọc được dữ liệu trong index.html, bỏ qua`)
        failed += 1
        continue
      }
      writeReportPage(reportDir, data)
      const { total, expected, unexpected, skipped } = data.stats
      console.log(
        `✅ ${label}: ${total} case (pass ${expected}, fail ${unexpected}, skip ${skipped})` +
          (newData ? '' : ' — dựng từ report gốc của Playwright')
      )
    } catch (error) {
      console.error(`❌ ${label}: ${error instanceof Error ? error.stack || error.message : String(error)}`)
      failed += 1
    }
  }
  process.exitCode = failed ? 1 : 0
}

main()
