// Port từ bộ cũ utils/report-data.ts — hành vi giữ nguyên
/**
 * Dữ liệu cho giao diện report mới (core/report-ui/) — đúng schema mà UI đọc.
 * Reporter gom dữ liệu thô của Playwright rồi gọi `buildReportData`.
 */

/** Một bước trong case. Tên field viết tắt để file data không phình. */
export type ReportStep = {
  /** title */
  t: string
  /** duration (ms) */
  d: number
  /** status: p = pass, f = fail, s = skip */
  s: 'p' | 'f' | 's'
  /** số lần bước giống hệt nhau lặp liên tiếp (hiện "×3"), 0 nếu không lặp */
  n: number
  /** số file đính kèm sinh ra trong bước */
  a: number
  /** số bước con */
  k: number
  /** số bước con bị lỗi */
  kf: number
}

export type ReportAttachment = {
  name: string
  type: string
  /** Đường dẫn tương đối tới file trong report (data/<sha1>.jpg). */
  path?: string
}

export type ReportTestStatus = 'passed' | 'failed' | 'skipped'

export type ReportTest = {
  id: string
  /** Mã case theo sheet: ABC_DEV-31_TC02. Rỗng với case setup. */
  code: string
  /** Tên màn hình kiểm thử. Rỗng khi title không có phần này. */
  screen: string
  /** Mô tả case. */
  name: string
  title: string
  file: string
  project: string
  line: number
  suite: string
  status: ReportTestStatus
  duration: number
  /** ISO string. */
  start: string
  worker: number
  url: string
  error?: { message: string; full: string; frame: string }
  /** Kỳ vọng do spec khai báo bằng expectedResult() — hiện ở cột KỲ VỌNG. */
  expectedBySpec?: string
  steps: ReportStep[]
  attachments: ReportAttachment[]
}

export type ReportStats = {
  total: number
  expected: number
  unexpected: number
  flaky: number
  skipped: number
  ok: boolean
}

export type ReportData = {
  meta: {
    /** Tên run — cũng là tên file khi bấm "Xuất báo cáo" (ABC_DEV-31-report.pdf). */
    runId: string
    startTime: number
    duration: number
    workers: number
    projects: string[]
  }
  stats: ReportStats
  files: { name: string; stats: ReportStats }[]
  tests: ReportTest[]
}

/**
 * Tách title theo quy ước đặt tên của dự án:
 *
 *   "ABC_DEV-31_TC02 | Danh sách bài viết — No.1: chọn hướng bằng △／▽"
 *    └─ code ───────┘   └─ screen ─────────┘   └─ name ──────────────┘
 *
 * Thiếu phần nào thì phần đó rỗng (case setup không có code/screen).
 */
export function splitTitle(title: string): { code: string; screen: string; name: string } {
  const [head, ...restParts] = title.split('|')
  const rest = restParts.join('|').trim()
  if (!rest) {
    return { code: '', screen: '', name: title.trim() }
  }
  const code = head.trim()
  // Dấu — (em dash) ngăn giữa tên màn hình và mô tả case.
  const dash = rest.indexOf('—')
  if (dash < 0) {
    return { code, screen: '', name: rest }
  }
  return { code, screen: rest.slice(0, dash).trim(), name: rest.slice(dash + 1).trim() }
}

/**
 * Danh sách ngắn cho badge suite + dòng `Project` trên header report: tên project Playwright
 * của cell là `<role|guest>@<viewport>@z<zoom>` (12 cell → chuỗi 300+ ký tự làm vỡ h1), nên
 * chỉ lấy phần role (`setup + guest + user`, bỏ trùng) — giống `setup + cms + cms-user` của bộ cũ.
 * Cột Project trong bảng case vẫn dùng tên cell đầy đủ.
 */
export function reportProjectLabels(projectNames: readonly string[]): string[] {
  return [...new Set(projectNames.filter(Boolean).map((name) => name.split('@')[0]))]
}

function emptyStats(): ReportStats {
  return { total: 0, expected: 0, unexpected: 0, flaky: 0, skipped: 0, ok: true }
}

function countInto(stats: ReportStats, status: ReportTestStatus): void {
  stats.total += 1
  if (status === 'failed') {
    stats.unexpected += 1
    stats.ok = false
  } else if (status === 'skipped') {
    stats.skipped += 1
  } else {
    stats.expected += 1
  }
}

export function buildReportData(input: {
  runId: string
  startTime: number
  duration: number
  workers: number
  projects: string[]
  tests: ReportTest[]
}): ReportData {
  const stats = emptyStats()
  const byFile = new Map<string, ReportStats>()

  for (const test of input.tests) {
    countInto(stats, test.status)
    let fileStats = byFile.get(test.file)
    if (!fileStats) {
      fileStats = emptyStats()
      byFile.set(test.file, fileStats)
    }
    countInto(fileStats, test.status)
  }

  return {
    meta: {
      runId: input.runId,
      startTime: input.startTime,
      duration: input.duration,
      workers: input.workers,
      projects: input.projects
    },
    stats,
    files: [...byFile].map(([name, fileStats]) => ({ name, stats: fileStats })),
    tests: input.tests
  }
}

/**
 * Gộp các bước giống hệt nhau nằm liền kề thành 1 dòng kèm số lần lặp — danh
 * sách bước của case responsive hay lặp cả chục lần cùng một thao tác.
 */
export function mergeRepeatedSteps(steps: ReportStep[]): ReportStep[] {
  const out: ReportStep[] = []
  for (const step of steps) {
    const previous = out[out.length - 1]
    if (previous && previous.t === step.t && previous.s === step.s) {
      previous.n = (previous.n || 1) + 1
      previous.d += step.d
      previous.a += step.a
      previous.k += step.k
      previous.kf += step.kf
      continue
    }
    out.push({ ...step })
  }
  return out
}
