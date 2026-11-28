// Port từ bộ cũ utils/report-history.ts — hành vi giữ nguyên, thêm cấp <project> vào đường dẫn history
import fs from 'node:fs'
import path from 'node:path'

/**
 * Lưu lịch sử của MỖI lần chạy: HTML report + video/trace được copy sang
 * folder mang tên run-id (xem core/report/run-id.ts) ngay khi runner kết thúc.
 *
 *   playwright-report/  ->  playwright-report-history/<project>/<runId>/
 *   test-results/       ->  test-results-history/<project>/<runId>/
 *
 * `playwright-report/` vẫn là bản "mới nhất" cho `npm run report`; bản history
 * là bản để lâu, mỗi lần chạy 1 folder.
 *
 * Chạy lại CÙNG một run-id sẽ GHI ĐÈ folder history của run-id đó (mỗi task
 * giữ đúng kết quả lần chạy gần nhất). Muốn giữ song song nhiều lần chạy của
 * cùng 1 ticket thì đặt run-id riêng: `E2E_RUN_ID=ABC_DEV-19-lan-2`.
 */
/**
 * Gốc chứa playwright-report/ + test-results/ của lần chạy này — trùng với
 * playwright.config.ts. Mặc định '.'; đặt `E2E_OUTPUT_ROOT=.runs/<ticket>` khi
 * chạy song song nhiều ticket để các run không xoá output của nhau.
 */
export const OUTPUT_ROOT = process.env.E2E_OUTPUT_ROOT?.trim() || '.'
/** Folder HTML report "mới nhất" của Playwright (playwright.config.ts). */
export const REPORT_DIR = path.join(OUTPUT_ROOT, 'playwright-report')

/** Hai thư mục history ở gốc repo (không phụ thuộc E2E_OUTPUT_ROOT). */
export const REPORT_HISTORY_DIR = 'playwright-report-history'
export const TEST_RESULTS_HISTORY_DIR = 'test-results-history'

const ARCHIVE_ENTRIES = [
  { from: REPORT_DIR, to: REPORT_HISTORY_DIR },
  { from: path.join(OUTPUT_ROOT, 'test-results'), to: TEST_RESULTS_HISTORY_DIR }
] as const

/** Chỉ tắt khi set rõ `E2E_ARCHIVE_REPORT=false` — mặc định luôn lưu history. */
export function isRunHistoryEnabled(): boolean {
  return process.env.E2E_ARCHIVE_REPORT?.trim().toLowerCase() !== 'false'
}

/**
 * Trả về danh sách folder đã ghi (đường dẫn tương đối với rootDir), vd
 * `playwright-report-history/<project>/<runId>`.
 *
 * `project` = tên dự án (E2E_PROJECT); rỗng thì rơi về layout cũ không có cấp project.
 *
 * `startedAt` (mốc bắt đầu run, ms): nếu HTML report còn cũ hơn mốc này nghĩa là
 * lần chạy vừa rồi KHÔNG sinh report mới (`--list`, hoặc bị đổi `--reporter=`),
 * lúc đó copy sang history chỉ tạo ra bản sao cũ mang tên run mới -> bỏ qua.
 */
export function archiveRunHistory(
  runId: string,
  project: string,
  rootDir: string = process.cwd(),
  startedAt?: number
): string[] {
  if (!isRunHistoryEnabled() || !runId) {
    return []
  }

  const reportIndex = path.resolve(rootDir, ARCHIVE_ENTRIES[0].from, 'index.html')
  if (startedAt !== undefined) {
    const writtenAt = fs.existsSync(reportIndex) ? fs.statSync(reportIndex).mtimeMs : 0
    if (writtenAt < startedAt) {
      return []
    }
  }

  const saved: string[] = []
  for (const entry of ARCHIVE_ENTRIES) {
    const source = path.resolve(rootDir, entry.from)
    // Không có gì để lưu: `--list`, run bị huỷ trước khi có report...
    if (!fs.existsSync(source)) {
      continue
    }
    const destination = path.resolve(rootDir, entry.to, project, runId)
    fs.rmSync(destination, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.cpSync(source, destination, { recursive: true })
    saved.push(path.join(entry.to, project, runId))
  }
  return saved
}

// ---------------------------------------------------------------- video/trace -> evidence

/** Video/trace Playwright ghi trong test-results/ của 1 case (attachment `video` / `trace`). */
export type TestMedia = {
  /** Thư mục evidence của case (evidence/<project>/<run>/<case>/<viewport>/z<zoom>), tuyệt đối. */
  evidenceDir: string
  caseId: string
  /** Lúc case bắt đầu — dùng đặt tên file video `<caseId>_<YYYYMMDD-HHmmss>.webm`. */
  startedAt: Date
  video?: string
  trace?: string
  /** Lần chạy lại thứ mấy (0 = lần đầu) → trace đặt tên `retry<N>_trace.zip` như ảnh evidence. */
  retry?: number
}

function stampFor(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

/**
 * Bổ sung video/trace vào evidence của từng case (`video/`, `log/trace.zip`) NẾU
 * fixture chưa lưu (đã có file .webm trong video/ hoặc đã có log/trace.zip thì
 * bỏ qua). Best-effort: file nguồn không còn thì bỏ, không ném lỗi.
 * Reporter gọi ngay ở onTestEnd (attachment đã có path lúc đó) — không chờ tới onExit,
 * vì một lần chạy khác trong cùng thư mục có thể xoá test-results/ trước khi run này kết thúc.
 * Trả về danh sách file đã copy (tuyệt đối).
 */
export function copyTestMediaToEvidence(items: readonly TestMedia[]): string[] {
  const copied: string[] = []
  for (const item of items) {
    const retryPrefix = item.retry && item.retry > 0 ? `retry${item.retry}_` : ''
    if (item.video && fs.existsSync(item.video)) {
      const videoDir = path.join(item.evidenceDir, 'video')
      const alreadySaved =
        fs.existsSync(videoDir) && fs.readdirSync(videoDir).some((name) => name.endsWith('.webm'))
      if (!alreadySaved) {
        const target = path.join(videoDir, `${retryPrefix}${item.caseId}_${stampFor(item.startedAt)}.webm`)
        fs.mkdirSync(videoDir, { recursive: true })
        fs.copyFileSync(item.video, target)
        copied.push(target)
      }
    }
    if (item.trace && fs.existsSync(item.trace)) {
      const target = path.join(item.evidenceDir, 'log', `${retryPrefix}trace.zip`)
      if (!fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.copyFileSync(item.trace, target)
        copied.push(target)
      }
    }
  }
  return copied
}
