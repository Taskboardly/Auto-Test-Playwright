/**
 * Dựng file evidence.docx (Word) cho 1 run — DESIGN §8.
 *
 * Nguồn dữ liệu (đọc từ đĩa, không cần chạy lại test):
 * - `evidence/<project>/<run>/results.csv` (9 cột, BOM) → danh sách case, trạng thái, thời gian.
 * - `evidence/<project>/<run>/<case>/<viewport>/z<zoom>/screenshots/*.jpg` → ảnh từng bước theo thứ tự tên.
 * - `.../log/steps.log` (nếu có) → mô tả bước làm caption ảnh.
 * - `playwright-report-history/<project>/<run>/index.html` (nếu có) → cột "Kỳ vọng" (expectedBySpec).
 *
 * Bố cục: trang bìa (dự án, run, ngày, tổng ĐẠT/LỖI/BỎ QUA) → bảng tóm tắt → mỗi case 1 mục:
 * tiêu đề `Mã case — Tên`, bảng (Màn hình, Kết quả, Kỳ vọng, Viewport, Zoom, Thời gian),
 * khung đỏ lý do nếu LỖI, rồi từng ảnh với caption `Bước NN — Mô tả`. Khổ A4 ngang, ảnh scale vừa trang.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertInchesToTwip
} from 'docx'
import { splitTitle } from '../report/report-data'

// ---------------------------------------------------------------- kiểu dữ liệu

export type CaseStatus = 'PASS' | 'FAIL' | 'FLAKY' | 'SKIP'

/** 1 dòng của results.csv (9 cột cố định của reporter). */
export type ResultRow = {
  case_id: string
  title: string
  project: string
  spec_file: string
  status: CaseStatus
  duration_s: string
  retries: string
  note: string
  evidence_dir: string
}

/** 1 mục case trong docx (= 1 dòng results.csv = 1 case × 1 cell viewport/zoom). */
export type DocxCase = {
  caseId: string
  title: string
  screen: string
  name: string
  status: CaseStatus
  /** Tên cell (cột `project` của results.csv), vd `admin@desktop-1920x1080@z150`. */
  cell: string
  viewportKey: string
  zoom: number
  durationS: string
  note: string
  expected: string
  /** Thư mục evidence của cell (tuyệt đối); có thể không tồn tại. */
  evidenceDir: string
  items: DocxEvidenceItem[]
}

/** Ảnh hoặc file text trong screenshots/, đã có caption. */
export type DocxEvidenceItem =
  | { kind: 'image'; file: string; caption: string }
  | { kind: 'text'; file: string; caption: string; content: string }

export type BuildEvidenceDocxOptions = {
  project: string
  runId: string
  /** Thư mục evidence/<project>/<run-id> (tuyệt đối). */
  evidenceRunDir: string
  /** Thư mục playwright-report-history/<project>/<run-id> (có index.html) — tuỳ chọn, để lấy Kỳ vọng. */
  reportDir?: string
  /** Tên hiển thị dự án (display_name trong config.yaml); mặc định = project. */
  displayName?: string
  /** Gốc repo để resolve `evidence_dir` tương đối trong results.csv; mặc định process.cwd(). */
  rootDir?: string
  /** Ngày chạy in trên trang bìa; mặc định suy từ run-id dạng ngày giờ, không được thì lấy mtime results.csv. */
  date?: Date
}

// ---------------------------------------------------------------- hằng số bố cục

/** A4 ngang: 11.69 × 8.27 inch. */
const PAGE_WIDTH_IN = 11.69
const PAGE_HEIGHT_IN = 8.27
const MARGIN_IN = 0.6
/** Ảnh rộng tối đa ~9.5 inch (DESIGN §8); cao tối đa chừa chỗ cho caption. */
const MAX_IMAGE_WIDTH_IN = 9.5
const MAX_IMAGE_HEIGHT_IN = PAGE_HEIGHT_IN - MARGIN_IN * 2 - 0.9
/** docx quy đổi px → EMU theo 96 dpi. */
const PX_PER_INCH = 96

const STATUS_LABEL: Record<CaseStatus, string> = {
  PASS: 'ĐẠT',
  FLAKY: 'ĐẠT (retry)',
  FAIL: 'LỖI',
  SKIP: 'BỎ QUA'
}

/** Màu nền/chữ theo trạng thái — cùng tông với report-ui (ĐẠT xanh, LỖI đỏ, BỎ QUA vàng). */
const STATUS_COLOR: Record<CaseStatus, { fill: string; text: string }> = {
  PASS: { fill: 'DFF6E2', text: '1D7D3E' },
  FLAKY: { fill: 'DFF6E2', text: '1D7D3E' },
  FAIL: { fill: 'FFEBE7', text: 'C13C36' },
  SKIP: { fill: 'FFEFD8', text: 'B9883C' }
}

const FONT = 'Arial'
const TABLE_BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C8' }
const CELL_BORDERS = { top: TABLE_BORDER, bottom: TABLE_BORDER, left: TABLE_BORDER, right: TABLE_BORDER }

// ---------------------------------------------------------------- results.csv

/** Parser CSV chuẩn RFC (ô bọc `"`, `""` = dấu nháy, xuống dòng trong ô), bỏ BOM. */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r') {
      // CRLF: bỏ \r, \n kế tiếp kết thúc dòng
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''))
}

/** Đọc results.csv của reporter (9 cột, BOM, CRLF). Thiếu file → []. */
export function readResultsCsv(file: string): ResultRow[] {
  if (!fs.existsSync(file)) {
    return []
  }
  const rows = parseCsv(fs.readFileSync(file, 'utf8'))
  if (!rows.length) {
    return []
  }
  const header = rows[0].map((h) => h.trim())
  const index = (name: string) => header.indexOf(name)
  const pick = (r: string[], name: string) => {
    const i = index(name)
    return i >= 0 ? (r[i] ?? '') : ''
  }
  return rows.slice(1).map((r) => {
    const status = pick(r, 'status').toUpperCase()
    return {
      case_id: pick(r, 'case_id'),
      title: pick(r, 'title'),
      project: pick(r, 'project'),
      spec_file: pick(r, 'spec_file'),
      status: (['PASS', 'FAIL', 'FLAKY', 'SKIP'].includes(status) ? status : 'FAIL') as CaseStatus,
      duration_s: pick(r, 'duration_s'),
      retries: pick(r, 'retries'),
      note: pick(r, 'note'),
      evidence_dir: pick(r, 'evidence_dir')
    }
  })
}

// ---------------------------------------------------------------- cell → viewport/zoom

/** `admin@desktop-1920x1080@z150` → { viewportKey, zoom }. Không khớp → rỗng/100. */
export function parseCellName(cell: string): { role: string; viewportKey: string; zoom: number } {
  const match = cell.match(/^([^@]*)@([^@]+)@z(\d+)$/)
  if (!match) {
    return { role: '', viewportKey: '', zoom: 100 }
  }
  return { role: match[1] === 'guest' ? '' : match[1], viewportKey: match[2], zoom: Number(match[3]) }
}

/** Đường dẫn evidence `.../<case>/<viewport>/z<zoom>` → { viewportKey, zoom } (dự phòng khi cell không khớp). */
function cellFromEvidenceDir(dir: string): { viewportKey: string; zoom: number } | null {
  const parts = dir.split(/[\\/]/).filter(Boolean)
  const last = parts[parts.length - 1] || ''
  const zoomMatch = last.match(/^z(\d+)$/)
  if (zoomMatch && parts.length >= 2) {
    return { viewportKey: parts[parts.length - 2], zoom: Number(zoomMatch[1]) }
  }
  return null
}

// ---------------------------------------------------------------- ảnh + caption

const IMAGE_EXT = /\.(jpe?g|png)$/i
/** `retry1_03_fill-login-username_PASS.jpg` → retry 1, bước 03, slug, status. */
const EVIDENCE_NAME = /^(?:retry(\d+)_)?(\d+)_(.+?)(?:_(PASS|FAIL))?\.([A-Za-z0-9]+)$/

/** Bỏ dấu, thường hoá, chỉ giữ a-z0-9 nối bằng `-` — để so slug tên file với keyword/đối tượng trong steps.log. */
export function normalizeSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** `fill-login-username` → `fill login username` (viết hoa chữ đầu). */
function humanizeSlug(slug: string): string {
  const text = slug.replace(/[-_]+/g, ' ').trim()
  return text ? text[0].toUpperCase() + text.slice(1) : slug
}

export type StepLogEntry = {
  no: number
  keyword: string
  target: string
  status: string
  description: string
}

/**
 * Đọc log/steps.log — mỗi dòng: thời gian ISO, bước, keyword, đối tượng, kết quả, ms[, mô tả]
 * (cột cách nhau bằng tab hoặc ` | `). Parser tha thứ: dòng không nhận ra thì bỏ qua.
 */
export function readStepsLog(file: string): StepLogEntry[] {
  if (!fs.existsSync(file)) {
    return []
  }
  const entries: StepLogEntry[] = []
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }
    let tokens = line.includes('\t') ? line.split('\t') : line.split(/\s*\|\s*/)
    tokens = tokens.map((t) => t.trim())
    // Bỏ ô trống cuối dòng (dòng kết thúc bằng " | ").
    while (tokens.length && !tokens[tokens.length - 1]) {
      tokens.pop()
    }
    // Bỏ cột thời gian ISO ở đầu nếu có.
    if (/^\d{4}-\d{2}-\d{2}T/.test(tokens[0])) {
      tokens.shift()
    }
    const noToken = tokens.shift() ?? ''
    const no = Number(noToken.replace(/^\D*/, ''))
    if (!Number.isFinite(no) || !noToken) {
      continue
    }
    // steps.log của executor ghi "keyword target" trong 1 cột; dạng cũ tách 2 cột — nhận cả 2.
    const isStatusOrMs = (t: string) => /^(pass|fail|skip|ok|ng|error)$/i.test(t) || /^\d+(\.\d+)?\s*(ms|s)?$/i.test(t)
    const what = tokens.shift() ?? ''
    let keyword = what
    let target = ''
    const space = what.indexOf(' ')
    if (space > 0) {
      keyword = what.slice(0, space)
      target = what.slice(space + 1).trim()
    } else if (tokens.length && !isStatusOrMs(tokens[0])) {
      target = tokens.shift() ?? ''
    }
    // Phần còn lại: kết quả, ms, mô tả (mô tả là mọi token không phải kết quả/ms).
    let status = ''
    const rest: string[] = []
    for (const token of tokens) {
      if (!status && /^(pass|fail|skip|ok|ng|error)$/i.test(token)) {
        status = token.toLowerCase()
      } else if (/^\d+(\.\d+)?\s*(ms|s)?$/i.test(token)) {
        // thời lượng — bỏ
      } else {
        rest.push(token)
      }
    }
    entries.push({ no, keyword, target, status, description: rest.join(' ').trim() })
  }
  return entries
}

/** Slug cố định do fixture/executor chụp (DESIGN §3.4, §5) — không phải bước trong sheet nên không tra steps.log. */
const KNOWN_SLUGS: Record<string, string> = {
  'ket-qua-cuoi': 'Kết quả cuối',
  'final-result': 'Kết quả cuối',
  loi: 'Lỗi tại bước thất bại'
}

function isKnownSlug(slug: string): boolean {
  return normalizeSlug(slug) in KNOWN_SLUGS
}

/**
 * Caption cho ảnh `NN_slug[_PASS|_FAIL]`: ưu tiên mô tả trong steps.log — khớp keyword+đối tượng với slug;
 * nếu mọi bước đều có ảnh (số ảnh bước = số dòng log) thì khớp theo số bước. Không khớp → lấy slug đọc được.
 */
function captionFor(fileName: string, log: StepLogEntry[], stepImageCount: number): string {
  const match = fileName.match(EVIDENCE_NAME)
  if (!match) {
    return fileName
  }
  const [, retry, no, slug, status] = match
  const normalized = normalizeSlug(slug)
  let description = KNOWN_SLUGS[normalized] ?? ''
  // executor đặt tên ảnh `NN_<số bước>-<keyword>-<đối tượng>` → số bước của tester nằm đầu slug, tin cậy nhất.
  // "Bước NN" trong caption lấy số này (NN của tên file là số thứ tự ảnh, lệch khi có bước không chụp);
  // ảnh ket-qua-cuoi / loi không có số bước → giữ số thứ tự ảnh.
  const stepNoInSlug = slug.match(/^(\d+)-/)
  // Ảnh `loi` (executor chụp khi bước lỗi): badge trên ảnh ghi số bước lỗi → caption lấy số bước FAIL trong steps.log.
  const failedStep = normalized === 'loi' && status === 'FAIL' ? log.find((entry) => entry.status === 'fail') : undefined
  const stepLabel = stepNoInSlug
    ? stepNoInSlug[1].padStart(2, '0')
    : failedStep
      ? String(failedStep.no).padStart(2, '0')
      : no
  if (!description && log.length) {
    const byStepNo = stepNoInSlug ? log.find((entry) => entry.no === Number(stepNoInSlug[1])) : undefined
    const bare = stepNoInSlug ? normalizeSlug(slug.slice(stepNoInSlug[0].length)) : normalized
    const bySlug = log.find(
      (entry) =>
        normalizeSlug(`${entry.keyword} ${entry.target}`) === bare ||
        normalizeSlug(`${entry.keyword}-${entry.target}`) === bare
    )
    // Chỉ tin số thứ tự ảnh khi mọi bước đều chụp (NN trên ảnh = số thứ tự bước).
    const byNo = log.length === stepImageCount ? log.find((entry) => entry.no === Number(no)) : undefined
    description = (byStepNo ?? bySlug ?? byNo)?.description ?? ''
  }
  const text = description || humanizeSlug(slug)
  const statusText = status === 'PASS' ? ' · ĐẠT' : status === 'FAIL' ? ' · KHÔNG ĐẠT' : ''
  const retryText = retry ? ` (retry ${retry})` : ''
  return `Bước ${stepLabel}${retryText} — ${text}${statusText}`
}

/** Sắp xếp tên file kiểu tự nhiên: 01_, 02_, …, 10_ (không xếp 10 trước 2). */
function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

/** Gom ảnh (+ file .txt ghi chú) trong `<cellDir>/screenshots/` theo thứ tự tên; không có thư mục con thì lấy ngay trong cellDir. */
export function collectEvidenceItems(cellDir: string): DocxEvidenceItem[] {
  if (!cellDir || !fs.existsSync(cellDir)) {
    return []
  }
  const shotsDir = path.join(cellDir, 'screenshots')
  const dir = fs.existsSync(shotsDir) ? shotsDir : cellDir
  const log = readStepsLog(path.join(cellDir, 'log', 'steps.log'))
  const files = fs
    .readdirSync(dir)
    .filter((f) => IMAGE_EXT.test(f) || /\.txt$/i.test(f))
    .sort(naturalCompare)
  // Số ảnh "bước" (bỏ ảnh kết quả cuối / ảnh lỗi) — dùng để biết có phải mọi bước đều chụp không.
  const stepImageCount = files.filter((f) => {
    const m = IMAGE_EXT.test(f) ? f.match(EVIDENCE_NAME) : null
    return m ? !isKnownSlug(m[3]) : false
  }).length
  const items: DocxEvidenceItem[] = []
  for (const file of files) {
    const full = path.join(dir, file)
    if (IMAGE_EXT.test(file)) {
      items.push({ kind: 'image', file: full, caption: captionFor(file, log, stepImageCount) })
    } else {
      const content = fs.readFileSync(full, 'utf8')
      items.push({ kind: 'text', file: full, caption: captionFor(file, log, stepImageCount), content })
    }
  }
  return items
}

/** Kích thước ảnh JPEG/PNG đọc từ header (không cần thư viện). Không đọc được → null. */
export function imageSize(buffer: Buffer): { width: number; height: number } | null {
  // PNG: 8 byte chữ ký + IHDR (width @16, height @20)
  if (buffer.length >= 24 && buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  // JPEG: duyệt marker tới SOFn
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buffer[offset + 1]
      if (marker === 0xff) {
        offset += 1
        continue
      }
      // Marker không có payload
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2
        continue
      }
      const length = buffer.readUInt16BE(offset + 2)
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof && offset + 8 < buffer.length) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
      }
      if (marker === 0xda) {
        break
      }
      offset += 2 + length
    }
  }
  return null
}

/** Scale ảnh vừa khổ A4 ngang: rộng ≤ 9.5in, cao ≤ phần còn lại của trang, không phóng to. */
function fitImage(width: number, height: number): { width: number; height: number } {
  const maxW = MAX_IMAGE_WIDTH_IN * PX_PER_INCH
  const maxH = MAX_IMAGE_HEIGHT_IN * PX_PER_INCH
  const scale = Math.min(1, maxW / width, maxH / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// ---------------------------------------------------------------- Kỳ vọng từ index.html

/** Lấy `window.__REPORT_DATA` nhúng trong index.html của report-ui; không có → null. */
export function readReportData(indexHtml: string): { tests?: { title?: string; code?: string; expectedBySpec?: string; project?: string }[] } | null {
  if (!fs.existsSync(indexHtml)) {
    return null
  }
  const html = fs.readFileSync(indexHtml, 'utf8')
  const marker = 'window.__REPORT_DATA = '
  const start = html.indexOf(marker)
  if (start < 0) {
    return null
  }
  // JSON đã escape mọi "<" nên "</script>" đầu tiên là điểm kết thúc (giống rebuild-report-ui).
  const end = html.indexOf('</script>', start)
  try {
    return JSON.parse(html.slice(start + marker.length, end))
  } catch {
    return null
  }
}

/** Map title → Kỳ vọng (expectedBySpec) và mã case → Kỳ vọng làm dự phòng. */
function expectedMap(reportDir?: string): { byTitle: Map<string, string>; byCode: Map<string, string> } {
  const byTitle = new Map<string, string>()
  const byCode = new Map<string, string>()
  const data = reportDir ? readReportData(path.join(reportDir, 'index.html')) : null
  for (const test of data?.tests ?? []) {
    if (!test.expectedBySpec) {
      continue
    }
    if (test.title && !byTitle.has(test.title)) {
      byTitle.set(test.title, test.expectedBySpec)
    }
    if (test.code && !byCode.has(test.code)) {
      byCode.set(test.code, test.expectedBySpec)
    }
  }
  return { byTitle, byCode }
}

// ---------------------------------------------------------------- gom dữ liệu case

/** Đọc results.csv + thư mục evidence thành danh sách DocxCase (public để CLI/agent khác dùng lại). */
export function collectDocxCases(opts: BuildEvidenceDocxOptions): DocxCase[] {
  const rootDir = opts.rootDir ?? process.cwd()
  const rows = readResultsCsv(path.join(opts.evidenceRunDir, 'results.csv'))
  const expected = expectedMap(opts.reportDir)

  return rows.map((row) => {
    const { screen, name } = splitTitle(row.title)
    const cell = parseCellName(row.project)
    const fromDir = cellFromEvidenceDir(row.evidence_dir)
    const viewportKey = cell.viewportKey || fromDir?.viewportKey || ''
    const zoom = cell.viewportKey ? cell.zoom : fromDir?.zoom ?? 100

    // evidence_dir trong csv là đường dẫn tương đối gốc repo; không có thì tự ghép theo cấu trúc DESIGN §5.
    const candidates = [
      row.evidence_dir ? path.resolve(rootDir, row.evidence_dir) : '',
      viewportKey ? path.join(opts.evidenceRunDir, row.case_id, viewportKey, `z${zoom}`) : '',
      path.join(opts.evidenceRunDir, row.case_id)
    ].filter(Boolean)
    const evidenceDir = candidates.find((dir) => fs.existsSync(dir)) ?? candidates[0]

    return {
      caseId: row.case_id,
      title: row.title,
      screen,
      name: name || row.title,
      status: row.status,
      cell: row.project,
      viewportKey,
      zoom,
      durationS: row.duration_s,
      note: row.note,
      expected: expected.byTitle.get(row.title) ?? expected.byCode.get(row.case_id) ?? '',
      evidenceDir,
      items: collectEvidenceItems(evidenceDir)
    }
  })
}

// ---------------------------------------------------------------- dựng docx

function text(value: string, options: { bold?: boolean; italics?: boolean; size?: number; color?: string; font?: string } = {}): TextRun {
  return new TextRun({ text: value, font: options.font ?? FONT, ...options })
}

function paragraph(value: string, options: { bold?: boolean; italics?: boolean; size?: number; color?: string; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number } = {}): Paragraph {
  const { align, after, ...run } = options
  return new Paragraph({ alignment: align, spacing: { after: after ?? 120 }, children: [text(value, run)] })
}

/** Ô bảng 1 dòng chữ; `fill` = màu nền hex không có #. */
function cell(value: string, options: { bold?: boolean; fill?: string; color?: string; width?: number } = {}): TableCell {
  const lines = value.split('\n')
  return new TableCell({
    borders: CELL_BORDERS,
    verticalAlign: VerticalAlign.CENTER,
    width: options.width ? { size: options.width, type: WidthType.DXA } : undefined,
    shading: options.fill ? { type: ShadingType.CLEAR, fill: options.fill, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: lines.map(
      (line) => new Paragraph({ spacing: { after: 0 }, children: [text(line, { bold: options.bold, color: options.color, size: 20 })] })
    )
  })
}

/** Bảng 2 cột Nhãn | Giá trị. */
function keyValueTable(rows: { label: string; value: string; fill?: string; color?: string }[], labelWidth = 2400): Table {
  const total = Math.round((PAGE_WIDTH_IN - MARGIN_IN * 2) * 1440)
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: [labelWidth, total - labelWidth],
    rows: rows.map(
      (row) =>
        new TableRow({
          children: [
            cell(row.label, { bold: true, fill: 'F3F1EC', width: labelWidth }),
            cell(row.value || '—', { fill: row.fill, color: row.color, width: total - labelWidth })
          ]
        })
    )
  })
}

/** Khung có viền màu + nền nhạt (lý do LỖI / lý do BỎ QUA). */
function noticeBox(label: string, body: string, color: string, fill: string): Paragraph {
  const border = { style: BorderStyle.SINGLE, size: 12, color, space: 4 }
  return new Paragraph({
    border: { top: border, bottom: border, left: border, right: border },
    shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
    spacing: { before: 120, after: 160 },
    children: [text(`${label}: `, { bold: true, color }), text(body || '(không có message lỗi)', { color })]
  })
}

function runDate(opts: BuildEvidenceDocxOptions): Date {
  if (opts.date) {
    return opts.date
  }
  // Run-id dạng YYYY-MM-DD_HH-mm-ss (mode datetime)
  const match = opts.runId.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})$/)
  if (match) {
    const [, y, mo, d, h, mi, s] = match.map(Number)
    return new Date(y, mo - 1, d, h, mi, s)
  }
  const csv = path.join(opts.evidenceRunDir, 'results.csv')
  return fs.existsSync(csv) ? fs.statSync(csv).mtime : new Date()
}

function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function coverPage(opts: BuildEvidenceDocxOptions, cases: DocxCase[]): (Paragraph | Table)[] {
  const totals = {
    pass: cases.filter((c) => c.status === 'PASS' || c.status === 'FLAKY').length,
    fail: cases.filter((c) => c.status === 'FAIL').length,
    skip: cases.filter((c) => c.status === 'SKIP').length
  }
  const displayName = opts.displayName || opts.project
  return [
    new Paragraph({ spacing: { before: 2400, after: 200 }, alignment: AlignmentType.CENTER, children: [text('EVIDENCE KIỂM THỬ TỰ ĐỘNG', { bold: true, size: 44 })] }),
    paragraph(displayName, { align: AlignmentType.CENTER, size: 32, after: 400 }),
    keyValueTable([
      { label: 'Dự án', value: displayName === opts.project ? opts.project : `${displayName} (${opts.project})` },
      { label: 'Run', value: opts.runId },
      { label: 'Ngày chạy', value: formatDate(runDate(opts)) },
      { label: 'Tổng số case', value: String(cases.length) },
      { label: 'ĐẠT', value: String(totals.pass), fill: STATUS_COLOR.PASS.fill, color: STATUS_COLOR.PASS.text },
      { label: 'LỖI', value: String(totals.fail), fill: STATUS_COLOR.FAIL.fill, color: STATUS_COLOR.FAIL.text },
      { label: 'BỎ QUA', value: String(totals.skip), fill: STATUS_COLOR.SKIP.fill, color: STATUS_COLOR.SKIP.text }
    ]),
    new Paragraph({ children: [new PageBreak()] })
  ]
}

/** Bảng tóm tắt mọi case (để người đọc nhìn nhanh trước khi lật từng mục). */
function summaryTable(cases: DocxCase[]): (Paragraph | Table)[] {
  const total = Math.round((PAGE_WIDTH_IN - MARGIN_IN * 2) * 1440)
  const widths = [2000, 6000, 3200, 1400, 1200, total - 2000 - 6000 - 3200 - 1400 - 1200]
  const header = ['Mã case', 'Tên case', 'Viewport', 'Zoom', 'Kết quả', 'Ghi chú']
  const rows = [
    new TableRow({
      tableHeader: true,
      children: header.map((h, i) => cell(h, { bold: true, fill: 'E5E2DA', width: widths[i] }))
    }),
    ...cases.map(
      (c) =>
        new TableRow({
          children: [
            cell(c.caseId, { width: widths[0] }),
            cell(c.screen ? `${c.screen} — ${c.name}` : c.name, { width: widths[1] }),
            cell(c.viewportKey || '—', { width: widths[2] }),
            cell(c.viewportKey ? `${c.zoom}%` : '—', { width: widths[3] }),
            cell(STATUS_LABEL[c.status], { bold: true, fill: STATUS_COLOR[c.status].fill, color: STATUS_COLOR[c.status].text, width: widths[4] }),
            cell(c.note.slice(0, 200), { width: widths[5] })
          ]
        })
    )
  ]
  return [
    new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { after: 160 }, children: [text('Tóm tắt kết quả', { bold: true, size: 32 })] }),
    new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: widths, rows }),
    new Paragraph({ children: [new PageBreak()] })
  ]
}

function caseSection(c: DocxCase, isLast: boolean): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = []
  out.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { after: 160 },
      children: [text(`${c.caseId} — ${c.name}`, { bold: true, size: 28 })]
    })
  )
  out.push(
    keyValueTable([
      { label: 'Màn hình', value: c.screen },
      { label: 'Kết quả', value: STATUS_LABEL[c.status], fill: STATUS_COLOR[c.status].fill, color: STATUS_COLOR[c.status].text },
      { label: 'Kỳ vọng', value: c.expected },
      { label: 'Viewport', value: c.viewportKey },
      { label: 'Zoom', value: c.viewportKey ? `${c.zoom}%` : '' },
      { label: 'Thời gian', value: c.durationS ? `${c.durationS}s` : '' }
    ])
  )
  if (c.status === 'FAIL') {
    out.push(noticeBox('Lý do lỗi', c.note, 'C13C36', 'FFEBE7'))
  } else if (c.status === 'SKIP') {
    // Case bỏ qua không chạy bước nào → không in ảnh (fixture cũng không chụp), chỉ ghi lý do.
    out.push(noticeBox('Lý do bỏ qua', c.note, 'B9883C', 'FFEFD8'))
    out.push(paragraph('(Case bỏ qua — không có bước nào được chạy nên không có ảnh evidence)', { italics: true, color: '666666' }))
    if (!isLast) {
      out.push(new Paragraph({ children: [new PageBreak()] }))
    }
    return out
  } else {
    out.push(paragraph('', { after: 120 }))
  }

  if (!c.items.length) {
    out.push(paragraph('(Không có ảnh evidence cho case này)', { italics: true, color: '666666' }))
  }
  for (const item of c.items) {
    if (item.kind === 'text') {
      out.push(paragraph(item.caption, { bold: true, size: 20, after: 60 }))
      const body = item.content.length > 3000 ? `${item.content.slice(0, 3000)}\n… (cắt bớt, xem file trong evidence/)` : item.content
      out.push(
        new Paragraph({
          spacing: { after: 160 },
          shading: { type: ShadingType.CLEAR, fill: 'F6F6F6', color: 'auto' },
          children: body.split('\n').flatMap((line, i) => [
            ...(i ? [new TextRun({ break: 1 })] : []),
            text(line, { font: 'Courier New', size: 18 })
          ])
        })
      )
      continue
    }
    let data: Buffer
    try {
      data = fs.readFileSync(item.file)
    } catch {
      out.push(paragraph(`${item.caption} — (không đọc được ảnh ${path.basename(item.file)})`, { italics: true, color: 'C13C36' }))
      continue
    }
    const size = imageSize(data) ?? { width: 1440, height: 900 }
    const fitted = fitImage(size.width, size.height)
    const type = /\.png$/i.test(item.file) ? 'png' : 'jpg'
    out.push(
      new Paragraph({
        keepNext: true,
        spacing: { before: 120, after: 40 },
        children: [new ImageRun({ type, data, transformation: fitted, altText: { title: item.caption, description: item.caption, name: path.basename(item.file) } })]
      })
    )
    out.push(paragraph(item.caption, { italics: true, size: 20, color: '444444', after: 200 }))
  }
  if (!isLast) {
    out.push(new Paragraph({ children: [new PageBreak()] }))
  }
  return out
}

/** Dựng evidence.docx cho 1 run và trả về Buffer (người gọi tự ghi file hoặc nhét vào zip). */
export async function buildEvidenceDocx(opts: BuildEvidenceDocxOptions): Promise<Buffer> {
  const cases = collectDocxCases(opts)
  const children: (Paragraph | Table)[] = [...coverPage(opts, cases)]
  if (cases.length) {
    children.push(...summaryTable(cases))
    cases.forEach((c, i) => children.push(...caseSection(c, i === cases.length - 1)))
  } else {
    children.push(paragraph('Run này không có results.csv hoặc không có case nào (chỉ chạy setup/--list).', { italics: true }))
  }

  const doc = new Document({
    creator: 'E2E Auto Test Base',
    title: `Evidence ${opts.project} ${opts.runId}`,
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [
      {
        properties: {
          page: {
            // docx tự hoán đổi width/height khi orientation = LANDSCAPE → truyền kích thước KHỔ ĐỨNG (8.27 × 11.69).
            size: {
              orientation: PageOrientation.LANDSCAPE,
              width: convertInchesToTwip(PAGE_HEIGHT_IN),
              height: convertInchesToTwip(PAGE_WIDTH_IN)
            },
            margin: {
              top: convertInchesToTwip(MARGIN_IN),
              bottom: convertInchesToTwip(MARGIN_IN),
              left: convertInchesToTwip(MARGIN_IN),
              right: convertInchesToTwip(MARGIN_IN)
            }
          }
        },
        children
      }
    ]
  })
  return Packer.toBuffer(doc)
}
