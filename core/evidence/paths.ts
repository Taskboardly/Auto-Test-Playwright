/**
 * NGUỒN DUY NHẤT tính đường dẫn evidence (DESIGN §5):
 *
 *   evidence/<project>/<run-id>/<caseId>/<viewportKey>/z<zoom>/
 *     screenshots/   ảnh NN_<slug>.jpg + NN_<slug>.txt
 *     video/         <caseId>_<YYYYMMDD-HHmmss>.webm
 *     log/           steps.log, requests.jsonl, trace.zip, error.txt
 *
 * evidence.ts, fixture, reporter, export đều gọi hàm ở đây — không tự ghép chuỗi.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { TestInfo } from '@playwright/test'
import type { CellMetadata, ProjectConfig, ViewportSize } from '../config/types'
import { caseIdFromTitle } from '../report/case-id'

export { caseIdFromTitle }

/** Tên 3 thư mục con trong thư mục case. */
export const EVIDENCE_SUBDIRS = {
  screenshots: 'screenshots',
  video: 'video',
  log: 'log'
} as const

export type CaseDirs = {
  /** Thư mục cell của case: <run>/<caseId>/<viewportKey>/z<zoom>. */
  root: string
  screenshots: string
  video: string
  log: string
}

/** Gốc thư mục evidence (E2E_EVIDENCE_DIR), mặc định `evidence` — giá trị thô, có thể là tương đối. */
export function evidenceRoot(): string {
  return process.env.E2E_EVIDENCE_DIR?.trim() || 'evidence'
}

/** Run-id do CLI/playwright.config đặt trước khi worker chạy — đọc lười. */
export function currentRunId(): string {
  return process.env.E2E_RUN_ID?.trim() || 'local'
}

/** Tên dự án (E2E_PROJECT) — ưu tiên metadata của project Playwright nếu có. */
export function projectNameOf(testInfo?: TestInfo): string {
  const fromMeta = testInfo ? (testInfo.project.metadata as Partial<CellMetadata> | undefined)?.e2eProject : ''
  return (fromMeta || process.env.E2E_PROJECT || '').trim() || 'default'
}

/** Đường dẫn TƯƠNG ĐỐI (so với cwd) của 1 lần chạy: evidence/<project>/<run-id>. Dùng cho results.csv, console. */
export function evidenceRunDirRel(project: string, runId: string): string {
  return path.join(evidenceRoot(), project, runId)
}

/** Đường dẫn TUYỆT ĐỐI của 1 lần chạy. */
export function evidenceRunDir(project: string, runId: string): string {
  return path.resolve(process.cwd(), evidenceRunDirRel(project, runId))
}

/** Đường dẫn TƯƠNG ĐỐI của cell 1 case: <run>/<caseId>/<viewportKey>/z<zoom>. */
export function evidenceCaseDirRel(
  project: string,
  runId: string,
  caseId: string,
  viewportKey: string,
  zoom: number
): string {
  return path.join(evidenceRunDirRel(project, runId), caseId, viewportKey, `z${zoom}`)
}

/** Đường dẫn TUYỆT ĐỐI của cell 1 case. */
export function evidenceCaseDir(
  project: string,
  runId: string,
  caseId: string,
  viewportKey: string,
  zoom: number
): string {
  return path.resolve(process.cwd(), evidenceCaseDirRel(project, runId, caseId, viewportKey, zoom))
}

/**
 * Cell (role/viewport/zoom) của test đang chạy — đọc từ `testInfo.project.metadata`
 * do core/runner/build-config.ts gắn. Thiếu (spec chạy ngoài ma trận, unit test)
 * → cell mặc định: guest, viewport theo `use.viewport` (Playwright mặc định 1280×720), zoom 100.
 */
export function cellOf(testInfo: TestInfo): CellMetadata {
  const meta = (testInfo.project.metadata || {}) as Partial<CellMetadata>
  const useViewport = (testInfo.project.use.viewport as ViewportSize | null | undefined) || undefined
  const viewport: ViewportSize =
    meta.viewport && meta.viewport.width && meta.viewport.height
      ? meta.viewport
      : { width: useViewport?.width ?? 1280, height: useViewport?.height ?? 720 }
  const zoom = Number(meta.zoom) > 0 ? Number(meta.zoom) : 100
  return {
    role: typeof meta.role === 'string' ? meta.role : '',
    viewportKey: meta.viewportKey || `${viewport.width}x${viewport.height}`,
    viewport,
    zoom,
    projectName: meta.projectName || testInfo.project.name,
    e2eProject: meta.e2eProject || projectNameOf(testInfo)
  }
}

/**
 * 4 thư mục của case đang chạy (mặc định tự mkdir). Evidence, fixture, log đều ghi vào đây.
 * `mkdir: false` = chỉ tính đường dẫn, không tạo — để case SKIP (không chạy bước nào) không để lại thư mục rỗng.
 */
export function caseDirs(testInfo: TestInfo, options: { mkdir?: boolean } = {}): CaseDirs {
  const cell = cellOf(testInfo)
  const root = evidenceCaseDir(
    cell.e2eProject,
    currentRunId(),
    caseIdFromTitle(testInfo.title),
    cell.viewportKey,
    cell.zoom
  )
  const dirs: CaseDirs = {
    root,
    screenshots: path.join(root, EVIDENCE_SUBDIRS.screenshots),
    video: path.join(root, EVIDENCE_SUBDIRS.video),
    log: path.join(root, EVIDENCE_SUBDIRS.log)
  }
  if (options.mkdir !== false) {
    for (const dir of Object.values(dirs)) {
      fs.mkdirSync(dir, { recursive: true })
    }
  }
  return dirs
}

/** Xoá các thư mục con rỗng (screenshots/video/log) rồi thư mục cell nếu rỗng — dùng cho case SKIP. Không bao giờ ném lỗi. */
export function removeEmptyCaseDirs(dirs: CaseDirs): void {
  const removeIfEmpty = (dir: string) => {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir)
      }
    } catch {
      // Dọn thư mục là phụ.
    }
  }
  removeIfEmpty(dirs.screenshots)
  removeIfEmpty(dirs.video)
  removeIfEmpty(dirs.log)
  removeIfEmpty(dirs.root)
}

/** `YYYYMMDD-HHmmss` theo giờ máy — dùng đặt tên file video. */
export function fileStamp(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}` +
    `-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  )
}

/** Tên file video của case: `<caseId>_<YYYYMMDD-HHmmss>.webm`. */
export function videoFileName(caseId: string, date: Date = new Date()): string {
  return `${caseId}_${fileStamp(date)}.webm`
}

// ---------------------------------------------------------------- config của worker

let cachedEvidenceSettings: ProjectConfig['evidence'] | null | undefined

/**
 * Phần `evidence` của ProjectConfig mà worker nhận qua `E2E_CONFIG_JSON`
 * (JSON của ResolvedProject hoặc ProjectConfig — DESIGN §2.2). Không có/JSON hỏng → null,
 * người gọi tự dùng mặc định. Đọc 1 lần rồi cache.
 */
export function evidenceSettings(): ProjectConfig['evidence'] | null {
  if (cachedEvidenceSettings !== undefined) {
    return cachedEvidenceSettings
  }
  cachedEvidenceSettings = null
  const raw = process.env.E2E_CONFIG_JSON
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { config?: Partial<ProjectConfig>; evidence?: ProjectConfig['evidence'] }
      const evidence = parsed.config?.evidence ?? parsed.evidence
      if (evidence && typeof evidence === 'object') {
        cachedEvidenceSettings = evidence
      }
    } catch {
      // JSON hỏng: coi như không có config, dùng mặc định.
    }
  }
  return cachedEvidenceSettings
}
