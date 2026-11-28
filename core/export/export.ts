/**
 * Xuất 1 run thành file zip gửi khách — DESIGN §8.
 *
 *   exports/<project>_<run-id>.zip
 *   ├── report/          ← playwright-report-history/<project>/<run-id>/ (index.html + data/)
 *   ├── evidence/        ← evidence/<project>/<run-id>/ (toàn bộ ảnh/video/log của run)
 *   ├── summary.md
 *   ├── results.csv
 *   └── evidence.docx    ← dựng bằng core/export/docx.ts
 *
 * Không có report history (E2E_ARCHIVE_REPORT=false) → vẫn xuất, chỉ cảnh báo thiếu report/.
 * Không có run → ném lỗi tiếng Việt kèm danh sách run có sẵn.
 */
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { parse as parseYaml } from 'yaml'
import { sanitizeFileName } from '../report/case-id'
import { buildEvidenceDocx } from './docx'

export type ExportRunOptions = {
  project: string
  runId: string
  /** Thư mục ghi zip; mặc định `<rootDir>/exports`. */
  outDir?: string
  /** Gốc repo (chứa evidence/, playwright-report-history/, projects/); mặc định process.cwd(). */
  rootDir?: string
  /** Gốc thư mục evidence; mặc định `E2E_EVIDENCE_DIR` hoặc `evidence`. */
  evidenceRoot?: string
  /** In cảnh báo/tiến trình ra console (mặc định true). */
  log?: (line: string) => void
}

export const HISTORY_ROOT = 'playwright-report-history'
export const EXPORTS_DIR = 'exports'

function evidenceRootOf(opts: { rootDir?: string; evidenceRoot?: string }): string {
  return path.resolve(opts.rootDir ?? process.cwd(), opts.evidenceRoot ?? process.env.E2E_EVIDENCE_DIR ?? 'evidence')
}

function historyRootOf(opts: { rootDir?: string }): string {
  return path.resolve(opts.rootDir ?? process.cwd(), HISTORY_ROOT)
}

function subdirs(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return []
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

/** Danh sách dự án trong `projects/*` (trừ `_template`), hợp thêm dự án đã có evidence/history. */
export function listProjects(opts: { rootDir?: string; evidenceRoot?: string } = {}): string[] {
  const rootDir = opts.rootDir ?? process.cwd()
  const fromProjects = subdirs(path.join(rootDir, 'projects')).filter((name) => name !== '_template' && !name.startsWith('.'))
  const fromEvidence = subdirs(evidenceRootOf(opts))
  const fromHistory = subdirs(historyRootOf(opts))
  return [...new Set([...fromProjects, ...fromEvidence, ...fromHistory])].sort()
}

/** Danh sách run của dự án (hợp evidence + history), mới nhất trước (theo mtime, cùng mtime thì theo tên giảm dần). */
export function listRuns(project: string, opts: { rootDir?: string; evidenceRoot?: string } = {}): string[] {
  const evidenceDir = path.join(evidenceRootOf(opts), project)
  const historyDir = path.join(historyRootOf(opts), project)
  const names = new Set([...subdirs(evidenceDir), ...subdirs(historyDir)])
  const mtime = (name: string) => {
    const candidates = [path.join(evidenceDir, name), path.join(historyDir, name)].filter((p) => fs.existsSync(p))
    return Math.max(0, ...candidates.map((p) => fs.statSync(p).mtimeMs))
  }
  return [...names].sort((a, b) => mtime(b) - mtime(a) || b.localeCompare(a))
}

/** Run mới nhất của dự án; không có → null. */
export function latestRun(project: string, opts: { rootDir?: string; evidenceRoot?: string } = {}): string | null {
  return listRuns(project, opts)[0] ?? null
}

/** display_name trong projects/<p>/config.yaml (nếu có) — chỉ đọc nhẹ, không validate. */
function displayNameOf(project: string, rootDir: string): string | undefined {
  const file = path.join(rootDir, 'projects', project, 'config.yaml')
  if (!fs.existsSync(file)) {
    return undefined
  }
  try {
    const config = parseYaml(fs.readFileSync(file, 'utf8')) as { display_name?: unknown } | null
    return typeof config?.display_name === 'string' ? config.display_name : undefined
  } catch {
    return undefined
  }
}

/** Tên file zip: `<project>_<run-id>.zip` (bỏ ký tự cấm trong tên file). */
export function exportZipName(project: string, runId: string): string {
  return `${sanitizeFileName(project)}_${sanitizeFileName(runId)}.zip`
}

/**
 * Xuất run → trả về đường dẫn tuyệt đối của file zip.
 * Lỗi (không có dự án/run) ném Error message tiếng Việt, có liệt kê lựa chọn sẵn có.
 */
export async function exportRun(opts: ExportRunOptions): Promise<string> {
  const rootDir = path.resolve(opts.rootDir ?? process.cwd())
  const log = opts.log ?? ((line: string) => console.log(line))
  const project = opts.project?.trim()
  const runId = opts.runId?.trim()
  if (!project) {
    throw new Error(`Chưa chọn dự án. Dự án có sẵn: ${listProjects(opts).join(', ') || '(chưa có)'}`)
  }
  if (!runId) {
    throw new Error(`Chưa chọn run của dự án "${project}". Run có sẵn: ${listRuns(project, opts).join(', ') || '(chưa có)'}`)
  }

  const evidenceRunDir = path.join(evidenceRootOf(opts), project, runId)
  const reportDir = path.join(historyRootOf(opts), project, runId)

  if (!fs.existsSync(evidenceRunDir)) {
    const runs = listRuns(project, opts)
    const hint = runs.length
      ? `Run có sẵn của "${project}" (mới nhất trước):\n  - ${runs.join('\n  - ')}`
      : `Dự án "${project}" chưa có run nào trong ${path.relative(rootDir, evidenceRootOf(opts)) || 'evidence'}/. Dự án có sẵn: ${listProjects(opts).join(', ') || '(chưa có)'}`
    throw new Error(`Không tìm thấy evidence của run "${runId}" (${path.relative(rootDir, evidenceRunDir)}).\n${hint}`)
  }

  const hasReport = fs.existsSync(path.join(reportDir, 'index.html'))
  if (!hasReport) {
    log(`⚠️ Không có report history (${path.relative(rootDir, reportDir)}/index.html) — zip sẽ không có report/.`)
  }

  const docx = await buildEvidenceDocx({
    project,
    runId,
    evidenceRunDir,
    reportDir: hasReport ? reportDir : undefined,
    displayName: displayNameOf(project, rootDir),
    rootDir
  })

  const zip = new AdmZip()
  if (hasReport) {
    zip.addLocalFolder(reportDir, 'report')
  }
  zip.addLocalFolder(evidenceRunDir, 'evidence')
  for (const name of ['summary.md', 'results.csv']) {
    const file = path.join(evidenceRunDir, name)
    if (fs.existsSync(file)) {
      zip.addLocalFile(file)
    } else {
      log(`⚠️ Run không có ${name} (run chỉ chạy setup hoặc --list?).`)
    }
  }
  zip.addFile('evidence.docx', docx)

  const outDir = path.resolve(rootDir, opts.outDir ?? EXPORTS_DIR)
  fs.mkdirSync(outDir, { recursive: true })
  const outPath = path.join(outDir, exportZipName(project, runId))
  zip.writeZip(outPath)
  return outPath
}
