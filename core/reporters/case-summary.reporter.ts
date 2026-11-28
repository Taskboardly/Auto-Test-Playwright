// Port từ bộ cũ reporters/case-summary.reporter.ts — hành vi giữ nguyên; chỉ đổi cách tính đường dẫn
// evidence/history (thêm cấp <project>, thư mục case theo viewport/zoom lấy từ metadata cell).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult
} from '@playwright/test/reporter'
import type { CellMetadata, RunIdMode } from '../config/types'
import { evidenceCaseDir, evidenceRunDir } from '../evidence/paths'
import { caseIdFromTitle } from '../report/case-id'
import { archiveRunHistory, copyTestMediaToEvidence, REPORT_DIR } from '../report/report-history'
import type { TestMedia } from '../report/report-history'
import { EXPECTED_ANNOTATION, SOURCE_ANNOTATION, URL_ANNOTATION, parseSourceAnnotation } from '../report/case-report'
import { buildReportData, mergeRepeatedSteps, reportProjectLabels, splitTitle } from '../report/report-data'
import type { ReportStep, ReportTest, ReportTestStatus } from '../report/report-data'
import { writeReportPage } from '../report/report-ui'

type CaseRow = {
  caseId: string
  title: string
  project: string
  file: string
  status: 'PASS' | 'FAIL' | 'FLAKY' | 'SKIP'
  rawStatus: string
  durationMs: number
  retries: number
  /** Lý do ngắn gọn: message lỗi (FAIL) hoặc lý do skip (SKIP). Rỗng khi PASS. */
  note: string
  evidenceDir: string
}

function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b?\[[0-9;]*m/g, '')
}

/** Đuôi file cho attachment không có path (nội dung nằm trong body). */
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

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

/**
 * Đọc E2E_CONFIG_JSON (ResolvedProject do CLI/playwright.config đặt cho worker).
 * Chỉ cần 2 thứ: tên dự án (dự phòng khi thiếu E2E_PROJECT) và run_id.mode.
 * Chấp nhận cả dạng { config: ProjectConfig } lẫn ProjectConfig thẳng.
 */
function readResolvedConfig(): { name: string; runIdMode: RunIdMode } {
  const fallback = { name: '', runIdMode: 'datetime' as RunIdMode }
  const raw = process.env.E2E_CONFIG_JSON
  if (!raw) {
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as { config?: unknown } & Record<string, unknown>
    const config = (parsed.config ?? parsed) as { name?: string; run_id?: { mode?: string } }
    return {
      name: typeof config.name === 'string' ? config.name : '',
      runIdMode: config.run_id?.mode === 'ticket' ? 'ticket' : 'datetime'
    }
  } catch {
    return fallback
  }
}

/**
 * Writes evidence/<project>/<runId>/summary.md and results.csv so QA can paste
 * pass/fail per case straight into the test-case sheet.
 */
export default class CaseSummaryReporter implements Reporter {
  private rows = new Map<string, CaseRow>()
  private runId = 'local'
  /** Tên dự án (E2E_PROJECT) — cấp thư mục đầu tiên của evidence/history. */
  private project = ''
  private rootDir = process.cwd()
  private testDir = process.cwd()
  private startedAt = Date.now()
  /** Đếm cả case của project setup — dùng để biết run này có thật sự chạy test không. */
  private ranTests = 0
  /** Dữ liệu cho giao diện report mới (core/report-ui/) — gom cả case của project setup. */
  private reportTests: ReportTest[] = []
  /** Chờ tới onExit mới biết file đính kèm nằm ở đâu trong report. */
  private pendingAttachments = new Map<
    string,
    { name: string; type: string; sha1: string; ext: string; content: Buffer | null }[]
  >()
  private runMeta = { startTime: Date.now(), duration: 0, workers: 1 }

  onBegin(config: FullConfig, _suite: Suite): void {
    const resolved = readResolvedConfig()
    this.runId = process.env.E2E_RUN_ID || 'local'
    this.project = process.env.E2E_PROJECT?.trim() || resolved.name || 'default'
    this.startedAt = Date.now()
    this.ranTests = 0
    this.reportTests = []
    this.pendingAttachments.clear()
    this.runMeta = { startTime: Date.now(), duration: 0, workers: config.workers }
    // config.rootDir is the testDir — evidence lives next to playwright.config.ts,
    // which is where the runner was started from.
    this.rootDir = process.cwd()
    this.testDir = config.rootDir

    // Run-id tự suy ra ("local" hoặc mã ticket) dùng lại đúng một folder —
    // xoá evidence của lần chạy trước để evidence luôn khớp lần chạy vừa xong.
    // Run-id do người chạy tự đặt (E2E_RUN_ID=...) thì không bao giờ bị xoá.
    // Mode datetime sinh run-id không bao giờ trùng nên không cần xoá.
    const reusesFolder = resolved.runIdMode !== 'datetime' || this.runId === 'local'
    if (process.env.E2E_RUN_ID_AUTO === 'true' && reusesFolder) {
      fs.rmSync(this.absolute(evidenceRunDir(this.project, this.runId)), {
        recursive: true,
        force: true
      })
    }
  }

  /** paths.ts có thể trả đường dẫn tương đối với gốc repo — quy về tuyệt đối. */
  private absolute(dir: string): string {
    return path.resolve(this.rootDir, dir)
  }

  /** Đường dẫn in ra CSV/console: tương đối với gốc repo như bộ cũ (`evidence/<project>/<run>/...`). */
  private display(dir: string): string {
    const abs = this.absolute(dir)
    const relative = path.relative(this.rootDir, abs)
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : abs
  }

  /**
   * Thư mục evidence của case = cell (viewport/zoom) lấy từ metadata project
   * Playwright (core/runner/build-config.ts gắn CellMetadata). Thiếu metadata
   * (spec chạy ngoài ma trận) thì suy cell mặc định y như `cellOf()` trong
   * core/evidence/paths.ts để cột evidence_dir trỏ đúng chỗ fixture đã ghi.
   */
  private caseDirOf(test: TestCase, caseId: string): string {
    const project = test.parent.project()
    const meta = (project?.metadata ?? {}) as Partial<CellMetadata>
    const useViewport = (project?.use.viewport as { width: number; height: number } | null | undefined) || undefined
    const viewport =
      meta.viewport && meta.viewport.width && meta.viewport.height
        ? meta.viewport
        : { width: useViewport?.width ?? 1280, height: useViewport?.height ?? 720 }
    const viewportKey = meta.viewportKey || `${viewport.width}x${viewport.height}`
    const zoom = Number(meta.zoom) > 0 ? Number(meta.zoom) : 100
    return evidenceCaseDir(meta.e2eProject || this.project, this.runId, caseId, viewportKey, zoom)
  }

  /**
   * File + dòng hiện ở cột "File test": case keyword-driven có annotation `source`
   * (file test case xlsx/yaml/csv + vị trí) — ưu tiên nó, vì test.location của mọi case
   * keyword đều là core/runner/keyword.spec.ts. Spec TS / setup không có → test.location.
   */
  private sourceOf(test: TestCase, result: TestResult): { file: string; line: number } {
    const annotation = (result.annotations ?? test.annotations).find((a) => a.type === SOURCE_ANNOTATION)
    const source = parseSourceAnnotation(annotation?.description)
    if (source) {
      return source
    }
    return { file: path.relative(this.testDir, test.location.file), line: test.location.line }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.ranTests += 1

    const outcome = test.outcome()
    const status: CaseRow['status'] =
      outcome === 'expected' ? 'PASS'
      : outcome === 'flaky' ? 'FLAKY'
      : outcome === 'skipped' ? 'SKIP'
      : 'FAIL'

    // Giao diện report mới lấy cả case của project setup (đăng nhập...)
    // để tổng số case khớp với những gì Playwright đã chạy.
    this.collectReportTest(test, result, status)

    if (test.parent.project()?.name === 'setup') {
      return
    }

    const caseId = caseIdFromTitle(test.title)
    const relativeFile = this.sourceOf(test, result).file
    const note = this.noteFor(status, test, result)
    const caseDir = this.caseDirOf(test, caseId)

    // Keyed by test id: the row of the final attempt wins.
    this.rows.set(test.id, {
      caseId,
      title: test.title,
      project: test.parent.project()?.name || '',
      file: relativeFile,
      status,
      rawStatus: result.status,
      durationMs: result.duration,
      retries: result.retry,
      note,
      evidenceDir: this.display(caseDir)
    })

    // Video/trace Playwright ghi ở test-results/ — copy NGAY vào evidence của case (video/, log/trace.zip)
    // khi fixture chưa tự lưu. Không chờ tới onExit: một lần chạy khác trong cùng thư mục (không đặt
    // E2E_OUTPUT_ROOT) có thể xoá test-results/ trước đó. Best-effort, chỉ cảnh báo khi lỗi.
    // Case SKIP không chạy bước nào → không có gì để chứng minh, không copy (đồng bộ với fixture).
    if (status === 'SKIP') {
      return
    }
    const media: TestMedia = {
      evidenceDir: this.absolute(caseDir),
      caseId,
      startedAt: result.startTime,
      retry: result.retry,
      video: result.attachments.find((attachment) => attachment.name === 'video' && attachment.path)?.path,
      trace: result.attachments.find((attachment) => attachment.name === 'trace' && attachment.path)?.path
    }
    try {
      copyTestMediaToEvidence([media])
    } catch (error) {
      console.warn(`⚠️ Không copy được video/trace vào evidence: ${String(error)}`)
    }
  }

  /** Bước của case, gộp các bước lặp liên tiếp cho gọn danh sách. */
  private stepsOf(result: TestResult): ReportStep[] {
    return mergeRepeatedSteps(
      result.steps.map((step) => ({
        t: step.title,
        d: step.duration,
        s: step.error ? ('f' as const) : ('p' as const),
        n: 0,
        a: step.attachments?.length ?? 0,
        k: step.steps.length,
        kf: step.steps.filter((child) => child.error).length
      }))
    )
  }

  /**
   * Playwright ghi file đính kèm vào report thành `data/<sha1 nội dung>.<ext>`,
   * nhưng lúc này report chưa được ghi nên chỉ băm sẵn, tới onExit mới dò ra
   * tên file thật.
   */
  private collectAttachments(test: TestCase, result: TestResult): void {
    const entries = result.attachments.map((attachment) => {
      const content = attachment.body ?? (attachment.path ? fs.readFileSync(attachment.path) : null)
      return {
        name: attachment.name,
        type: attachment.contentType,
        sha1: content ? crypto.createHash('sha1').update(content).digest('hex') : '',
        ext: attachment.path ? path.extname(attachment.path) : extensionFor(attachment.contentType),
        // Attachment dạng text được report gốc nhúng thẳng, không ghi ra data/
        // -> giữ lại nội dung để tự ghi file, QA còn mở được. Ảnh/video thì bỏ
        // (Playwright đã ghi rồi) cho khỏi ôm cả trăm MB trong bộ nhớ.
        content: content && attachment.contentType.startsWith('text/') ? content : null
      }
    })
    this.pendingAttachments.set(test.id, entries)
  }

  private collectReportTest(test: TestCase, result: TestResult, status: CaseRow['status']): void {
    const { code, screen, name } = splitTitle(test.title)
    const message = stripAnsi(result.error?.message || '')
    const snippet = stripAnsi(
      (result.error as { snippet?: string } | undefined)?.snippet || result.error?.stack || ''
    )
    const reportStatus: ReportTestStatus =
      status === 'FAIL' ? 'failed' : status === 'SKIP' ? 'skipped' : 'passed'

    this.collectAttachments(test, result)
    const source = this.sourceOf(test, result)
    this.reportTests.push({
      id: test.id,
      code,
      screen,
      name,
      title: test.title,
      file: source.file,
      project: test.parent.project()?.name || '',
      line: source.line,
      // Chỉ lấy tiêu đề của describe; case nằm thẳng trong file thì để rỗng.
      suite: test.parent.type === 'describe' ? test.parent.title : '',
      status: reportStatus,
      duration: result.duration,
      start: result.startTime.toISOString(),
      worker: result.workerIndex,
      url:
        (result.annotations ?? test.annotations).find(
          (annotation) => annotation.type === URL_ANNOTATION
        )?.description || '',
      // message = đoạn đầu (mô tả lỗi), full = cả phần diff expected/received.
      // Cắt bỏ "Call log:" của Playwright: UI dò dòng bắt đầu bằng -/+ để dựng
      // 2 cột kỳ vọng/thực tế, call log lọt vào là hiện nhầm dòng log thành
      // "kỳ vọng".
      error: message
        ? {
            message: message.split('\n\n')[0].trim(),
            full: message.split(/\nCall log:/)[0].trimEnd(),
            frame: snippet
          }
        : undefined,
      expectedBySpec:
        (result.annotations ?? test.annotations).find(
          (annotation) => annotation.type === EXPECTED_ANNOTATION
        )?.description || undefined,
      steps: this.stepsOf(result),
      attachments: []
    })
  }

  /**
   * FAIL -> dòng đầu tiên của error message.
   * SKIP -> lý do truyền vào test.skip(condition, 'lý do') / test.fixme(...),
   * đọc từ test.annotations (Playwright tự ghi annotation type "skip"/"fixme"
   * kèm description khi gọi test.skip trong thân test).
   */
  private noteFor(status: CaseRow['status'], test: TestCase, result: TestResult): string {
    if (status === 'FAIL') {
      return stripAnsi(result.error?.message || '').split('\n')[0].slice(0, 300)
    }
    if (status === 'SKIP') {
      const reasons = test.annotations
        .filter((annotation) => annotation.type === 'skip' || annotation.type === 'fixme')
        .map((annotation) => annotation.description)
        .filter((description): description is string => Boolean(description))
      return reasons.length ? reasons.join(' | ') : 'Không có lý do cụ thể (test.skip không kèm message).'
    }
    return ''
  }

  async onEnd(result: FullResult): Promise<void> {
    this.runMeta.startTime = result.startTime.getTime()
    this.runMeta.duration = result.duration

    const rows = [...this.rows.values()]
    if (!rows.length) {
      return
    }

    const runDir = evidenceRunDir(this.project, this.runId)
    const outDir = this.absolute(runDir)
    fs.mkdirSync(outDir, { recursive: true })

    const totals = {
      pass: rows.filter((row) => row.status === 'PASS' || row.status === 'FLAKY').length,
      fail: rows.filter((row) => row.status === 'FAIL').length,
      skip: rows.filter((row) => row.status === 'SKIP').length
    }

    // ---- results.csv (UTF-8 BOM so Excel opens Japanese/Vietnamese text correctly)
    const header = ['case_id', 'title', 'project', 'spec_file', 'status', 'duration_s', 'retries', 'note', 'evidence_dir']
    const csvLines = [header.join(',')]
    for (const row of rows) {
      csvLines.push([
        row.caseId,
        row.title,
        row.project,
        row.file,
        row.status,
        (row.durationMs / 1000).toFixed(1),
        String(row.retries),
        row.note,
        row.evidenceDir
      ].map(csvEscape).join(','))
    }
    fs.writeFileSync(path.join(outDir, 'results.csv'), '\uFEFF' + csvLines.join('\r\n'), 'utf8')

    // ---- summary.md
    const statusIcon = (status: CaseRow['status']) =>
      status === 'PASS' ? '✅ PASS'
      : status === 'FLAKY' ? '⚠️ PASS (retry)'
      : status === 'SKIP' ? '⏭️ SKIP'
      : '❌ FAIL'

    const escapeCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ')

    const lines: string[] = []
    lines.push(`# Kết quả E2E — run \`${this.runId}\``)
    lines.push('')
    lines.push(`- Tổng: **${rows.length}** case — ✅ ${totals.pass} pass / ❌ ${totals.fail} fail / ⏭️ ${totals.skip} skip`)
    lines.push(`- Kết quả tổng thể: **${result.status.toUpperCase()}**`)
    lines.push('')

    const failRows = rows.filter((row) => row.status === 'FAIL')
    if (failRows.length) {
      lines.push(`## ❌ Case FAIL (${failRows.length})`)
      lines.push('')
      lines.push('| Case ID | Tên case | Lý do fail |')
      lines.push('|---|---|---|')
      for (const row of failRows) {
        lines.push(`| ${row.caseId} | ${escapeCell(row.title)} | ${escapeCell(row.note) || '(không có message lỗi)'} |`)
      }
      lines.push('')
    }

    const skipRows = rows.filter((row) => row.status === 'SKIP')
    if (skipRows.length) {
      lines.push(`## ⏭️ Case SKIP (${skipRows.length})`)
      lines.push('')
      lines.push('| Case ID | Tên case | Lý do skip |')
      lines.push('|---|---|---|')
      for (const row of skipRows) {
        lines.push(`| ${row.caseId} | ${escapeCell(row.title)} | ${escapeCell(row.note)} |`)
      }
      lines.push('')
    }

    lines.push('## Toàn bộ kết quả')
    lines.push('')
    lines.push('| Case ID | Tên case | Project | Kết quả | Ghi chú | Thời gian | Evidence |')
    lines.push('|---|---|---|---|---|---|---|')
    for (const row of rows) {
      lines.push(
        `| ${row.caseId} | ${escapeCell(row.title)} | ${row.project} ` +
        `| ${statusIcon(row.status)} | ${escapeCell(row.note)} | ${(row.durationMs / 1000).toFixed(1)}s | \`${row.evidenceDir}\` |`
      )
    }
    lines.push('')
    fs.writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n'), 'utf8')

    const shownRunDir = this.display(runDir)
    console.log('')
    console.log(`📋 Case summary : ${path.join(shownRunDir, 'summary.md')}`)
    console.log(`📋 Results CSV  : ${path.join(shownRunDir, 'results.csv')}`)
    console.log(`🖼️ Evidence     : ${shownRunDir}/<case-id>/`)
  }

  /**
   * Chạy SAU khi mọi reporter đã ghi xong (Playwright gọi onExit ngay trước
   * khi runner thoát), nên lúc này playwright-report/ đã đầy đủ để copy sang
   * history. Đây là lý do việc lưu history nằm ở reporter chứ không nằm ở
   * globalTeardown.
   */
  async onExit(): Promise<void> {
    // `--list` (và run không khớp case nào) vẫn gọi reporter nhưng không chạy
    // test nào -> report rỗng, copy đè lên history của ticket là mất dữ liệu.
    if (!this.ranTests) {
      return
    }

    let saved: string[] = []
    try {
      // Giao diện report mới thay index.html của Playwright. Ghi TRƯỚC khi copy
      // sang history để bản history cũng là giao diện mới.
      this.writeNewReportPage()

      saved = archiveRunHistory(this.runId, this.project, this.rootDir, this.startedAt)
    } catch (error) {
      // Lưu history hỏng thì cũng không được làm hỏng kết quả run.
      console.warn(`⚠️ Không lưu được history của run "${this.runId}": ${String(error)}`)
      return
    }
    for (const folder of saved) {
      console.log(`🗂️ History      : ${folder}`)
    }
  }

  /**
   * Dựng index.html theo giao diện mới (core/report-ui/) trong thư mục report
   * của Playwright. Đường dẫn file đính kèm lấy từ chính `data/` mà Playwright
   * vừa ghi: tên file là sha1 nội dung nên dò bằng map sha1 -> tên file.
   */
  private writeNewReportPage(): void {
    const reportDir = path.resolve(this.rootDir, REPORT_DIR)
    const dataDir = path.join(reportDir, 'data')
    const bySha1 = new Map<string, string>()
    if (fs.existsSync(dataDir)) {
      for (const file of fs.readdirSync(dataDir)) {
        bySha1.set(path.parse(file).name, file)
      }
    }

    for (const test of this.reportTests) {
      test.attachments = (this.pendingAttachments.get(test.id) ?? []).map((entry) => {
        let file = bySha1.get(entry.sha1)
        // Report gốc nhúng attachment text vào trong index.html nên data/ không
        // có file -> tự ghi ra để giao diện mới link tới được.
        if (!file && entry.content && entry.sha1) {
          file = `${entry.sha1}${entry.ext || '.txt'}`
          fs.mkdirSync(dataDir, { recursive: true })
          fs.writeFileSync(path.join(dataDir, file), entry.content)
          bySha1.set(entry.sha1, file)
        }
        return {
          name: entry.name,
          type: entry.type,
          // Không có file nghĩa là attachment dạng text được nhúng thẳng vào
          // report gốc — UI hiển thị "không có file" thay vì link hỏng.
          ...(file ? { path: `data/${file}` } : {})
        }
      })
    }

    const projects = reportProjectLabels(this.reportTests.map((test) => test.project))
    writeReportPage(
      reportDir,
      buildReportData({
        runId: this.runId,
        startTime: this.runMeta.startTime,
        duration: this.runMeta.duration,
        workers: this.runMeta.workers,
        projects,
        tests: this.reportTests
      })
    )
  }

  printsToStdio(): boolean {
    return false
  }
}
