/**
 * Nạp test case / từ điển phần tử / dữ liệu của 1 project (DESIGN §3.1–3.3).
 *
 *   loadTestCases({ root, config })      async — đọc Excel/YAML/CSV theo config.test_cases
 *   loadTestCasesSync({ root, config })  sync  — dùng trong keyword.spec.ts (Playwright nạp spec đồng bộ):
 *                                        đọc cache .generated/<project>/cases.json nếu còn mới, không thì
 *                                        tự parse YAML/CSV; Excel bắt buộc phải có cache (CLI ghi sẵn).
 *   writeCasesCache({ root, config }, files)   ghi cache trên.
 *   loadElements({ root, config })       gộp elements/*.yaml → ElementDictionary
 *   loadData({ root, config })           gộp data/*.yaml → object
 *
 * Mọi lỗi định dạng ném TestCaseFormatError với thông báo tiếng Việt: file, sheet, dòng, cột, cách sửa.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { ElementDef, ElementDictionary, ProjectConfig, Step, TestCase, TestCaseFile } from '../../config/types'
import { normalizeKey } from '../values'
import { readCsvTable } from './csv'
import { readXlsxTables } from './xlsx'
import { readYamlCases, readYamlObject } from './yaml'
import type { RawCaseItem, RawItem } from './yaml'

export type LoaderInput = { root: string; config: ProjectConfig }

/** Bảng thô do xlsx.ts/csv.ts trả về. */
export type Table = {
  name: string
  /** Số dòng của header (1-based); 0 = sheet trống. */
  headerRow: number
  header: string[]
  rows: TableRow[]
}
export type TableRow = { row: number; cells: string[] }

// ---------------------------------------------------------------- lỗi

export type FormatErrorDetail = {
  file: string
  sheet?: string
  row?: number
  column?: string
  /** Chuyện gì sai. */
  problem: string
  /** Sửa thế nào. */
  fix?: string
}

/** Lỗi định dạng file test case / elements / data — thông báo đủ file, sheet, dòng, cột, cách sửa. */
export class TestCaseFormatError extends Error {
  readonly detail: FormatErrorDetail

  constructor(detail: FormatErrorDetail) {
    const lines = [`Lỗi định dạng test case: ${detail.problem}`, `  File: ${detail.file}`]
    if (detail.sheet) lines.push(`  Sheet: ${detail.sheet}`)
    if (detail.row) lines.push(`  Dòng: ${detail.row}`)
    if (detail.column) lines.push(`  Cột: ${detail.column}`)
    if (detail.fix) lines.push(`  Cách sửa: ${detail.fix}`)
    super(lines.join('\n'))
    this.name = 'TestCaseFormatError'
    this.detail = detail
  }
}

// ---------------------------------------------------------------- alias cột (đã chuẩn hoá bằng normalizeKey)

type CaseField = 'id' | 'screen' | 'name' | 'expected' | 'role' | 'viewports' | 'zooms' | 'tags' | 'skip'
type StepField = 'id' | 'no' | 'keyword' | 'target' | 'value' | 'description' | 'capture'

const CASE_COLUMNS: Record<CaseField, { label: string; aliases: string[] }> = {
  id: { label: 'Mã case', aliases: ['ma case', 'case id', 'caseid', 'id', 'ma', 'tc id', 'test case id', 'ma test case'] },
  screen: { label: 'Màn hình', aliases: ['man hinh', 'screen', 'man', 'page', 'chuc nang', 'feature'] },
  name: { label: 'Tên case', aliases: ['ten case', 'name', 'ten', 'title', 'case name', 'ten test case', 'test case', 'noi dung'] },
  expected: { label: 'Kỳ vọng', aliases: ['ky vong', 'expected', 'expected result', 'ket qua mong doi', 'ket qua ky vong', 'mong doi'] },
  role: { label: 'Role', aliases: ['role', 'vai tro', 'tai khoan', 'account', 'quyen'] },
  viewports: { label: 'Viewports', aliases: ['viewports', 'viewport', 'thiet bi', 'device', 'devices', 'kich thuoc man hinh'] },
  zooms: { label: 'Zooms', aliases: ['zooms', 'zoom', 'zoom levels', 'ty le zoom', 'phong to'] },
  tags: { label: 'Tags', aliases: ['tags', 'tag', 'nhan', 'nhom'] },
  skip: { label: 'Bỏ qua (lý do)', aliases: ['bo qua ly do', 'bo qua', 'skip', 'skip reason', 'skipreason', 'ly do bo qua', 'ly do'] }
}

const STEP_COLUMNS: Record<StepField, { label: string; aliases: string[] }> = {
  id: CASE_COLUMNS.id,
  no: { label: 'Bước', aliases: ['buoc', 'step', 'step no', 'stt', 'no', 'so buoc', 'thu tu', 'order'] },
  keyword: { label: 'Keyword', aliases: ['keyword', 'tu khoa', 'hanh dong', 'action', 'thao tac', 'lenh'] },
  target: { label: 'Đối tượng', aliases: ['doi tuong', 'target', 'phan tu', 'element', 'locator', 'selector'] },
  value: { label: 'Giá trị', aliases: ['gia tri', 'value', 'du lieu', 'data', 'input', 'tham so'] },
  description: { label: 'Mô tả', aliases: ['mo ta', 'description', 'caption', 'ghi chu', 'note', 'desc', 'chu thich'] },
  capture: { label: 'Chụp ảnh', aliases: ['chup anh', 'capture', 'screenshot', 'chup', 'anh', 'chup man hinh'] }
}

const CASE_REQUIRED: CaseField[] = ['id', 'name']
const STEP_REQUIRED: StepField[] = ['id', 'keyword']

/** Mã case phải đặt được tên thư mục evidence (khớp caseIdFromTitle của report). */
const CASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

function fieldOfHeader<F extends string>(header: string, columns: Record<F, { aliases: string[] }>): F | undefined {
  const key = normalizeKey(header)
  if (!key) {
    return undefined
  }
  for (const field of Object.keys(columns) as F[]) {
    if (columns[field].aliases.includes(key)) {
      return field
    }
  }
  return undefined
}

/** Header sheet → vị trí cột từng field; thiếu cột bắt buộc → lỗi. */
function mapColumns<F extends string>(
  table: Table,
  columns: Record<F, { label: string; aliases: string[] }>,
  required: F[],
  where: { file: string; sheet?: string }
): Partial<Record<F, number>> {
  const map: Partial<Record<F, number>> = {}
  table.header.forEach((header, index) => {
    const field = fieldOfHeader(header, columns)
    if (field === undefined) {
      return
    }
    if (map[field] !== undefined) {
      throw new TestCaseFormatError({
        ...where,
        row: table.headerRow,
        column: header,
        problem: `Cột "${header}" và "${table.header[map[field] as number]}" cùng là cột ${columns[field].label}`,
        fix: 'Xoá bớt 1 cột trùng ở dòng header'
      })
    }
    map[field] = index
  })
  for (const field of required) {
    if (map[field] === undefined) {
      const expected = (Object.values(columns) as { label: string }[]).map((column) => column.label).join(' | ')
      throw new TestCaseFormatError({
        ...where,
        row: table.headerRow || 1,
        column: columns[field].label,
        problem: table.headerRow
          ? `Thiếu cột "${columns[field].label}" (header đang có: ${table.header.filter(Boolean).join(' | ') || 'trống'})`
          : 'Sheet trống, không có dòng header',
        fix: `Dòng header phải có các cột: ${expected} (không phân biệt hoa/thường/dấu; có thể dùng tên tiếng Anh ${columns[field].aliases[1] ?? columns[field].aliases[0]})`
      })
    }
  }
  return map
}

// ---------------------------------------------------------------- parse giá trị ô

function splitList(text: string): string[] {
  return text
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

function parseZooms(raw: unknown, where: FormatErrorDetail): number[] {
  const items = Array.isArray(raw) ? raw.map((item) => String(item).trim()) : splitList(asString(raw))
  return items.map((item) => {
    const zoom = Number(item.replace(/%$/, ''))
    if (!Number.isFinite(zoom) || zoom <= 0) {
      throw new TestCaseFormatError({
        ...where,
        problem: `Zoom "${item}" không phải số`,
        fix: 'Ghi các mức zoom bằng số, cách nhau bằng ";" — vd 100; 150'
      })
    }
    return zoom
  })
}

function parseCapture(raw: unknown, where: FormatErrorDetail): boolean | undefined {
  if (typeof raw === 'boolean') {
    return raw
  }
  const text = normalizeKey(asString(raw))
  if (text === '') {
    return undefined
  }
  if (['y', 'yes', 'true', '1', 'co', 'x', 'on'].includes(text)) {
    return true
  }
  if (['n', 'no', 'false', '0', 'khong', 'off'].includes(text)) {
    return false
  }
  throw new TestCaseFormatError({
    ...where,
    problem: `Giá trị "${asString(raw)}" ở cột Chụp ảnh không hợp lệ`,
    fix: 'Ghi Y (chụp), N (không chụp) hoặc để trống (theo cấu hình evidence.capture của project)'
  })
}

function parseStepNo(raw: unknown, fallback: number, where: FormatErrorDetail): number {
  const text = asString(raw)
  if (text === '') {
    return fallback
  }
  const no = Number(text)
  if (!Number.isInteger(no) || no <= 0) {
    throw new TestCaseFormatError({
      ...where,
      problem: `Số bước "${text}" không phải số nguyên dương`,
      fix: 'Ghi 1, 2, 3… hoặc để trống để tự đánh số theo thứ tự dòng'
    })
  }
  return no
}

function asString(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (Array.isArray(value)) {
    return value.map((item) => asString(item)).join('; ')
  }
  if (typeof value === 'object') {
    return JSON.stringify(value)
  }
  return String(value).trim()
}

// ---------------------------------------------------------------- dựng TestCase

type CaseFields = Partial<Record<CaseField, unknown>>
type StepFields = Partial<Record<StepField, unknown>>

function buildCase(
  fields: CaseFields,
  where: FormatErrorDetail,
  source: TestCase['source'],
  columnLabel: (field: CaseField) => string
): TestCase {
  const id = asString(fields.id)
  if (!id) {
    throw new TestCaseFormatError({ ...where, column: columnLabel('id'), problem: 'Mã case trống', fix: 'Điền mã case (vd TC-001)' })
  }
  if (!CASE_ID_PATTERN.test(id)) {
    throw new TestCaseFormatError({
      ...where,
      column: columnLabel('id'),
      problem: `Mã case "${id}" có ký tự không hợp lệ`,
      fix: 'Mã case chỉ gồm chữ không dấu, số, "-", "_", "." và không có khoảng trắng (vd TC-001, LOGIN_01)'
    })
  }
  const name = asString(fields.name)
  if (!name) {
    throw new TestCaseFormatError({ ...where, column: columnLabel('name'), problem: `Case ${id} chưa có tên`, fix: 'Điền cột Tên case' })
  }
  const viewports = Array.isArray(fields.viewports)
    ? fields.viewports.map((item) => asString(item)).filter(Boolean)
    : splitList(asString(fields.viewports))
  return {
    id,
    screen: asString(fields.screen),
    name,
    expected: asString(fields.expected),
    role: asString(fields.role),
    viewports,
    zooms: parseZooms(fields.zooms, { ...where, column: columnLabel('zooms') }),
    tags: Array.isArray(fields.tags) ? fields.tags.map((item) => asString(item)).filter(Boolean) : splitList(asString(fields.tags)),
    skipReason: asString(fields.skip),
    steps: [],
    source
  }
}

function buildStep(
  fields: StepFields,
  fallbackNo: number,
  where: FormatErrorDetail,
  source: Step['source'],
  columnLabel: (field: StepField) => string
): Step {
  const keyword = asString(fields.keyword)
  if (!keyword) {
    throw new TestCaseFormatError({ ...where, column: columnLabel('keyword'), problem: 'Cột Keyword trống', fix: 'Điền keyword (goto, click, fill, expect_visible…) hoặc xoá dòng' })
  }
  return {
    no: parseStepNo(fields.no, fallbackNo, { ...where, column: columnLabel('no') }),
    keyword,
    target: asString(fields.target),
    value: asString(fields.value),
    description: asString(fields.description),
    capture: parseCapture(fields.capture, { ...where, column: columnLabel('capture') }),
    source
  }
}

/** Excel/CSV: sheet cases + sheet steps → TestCase[]. */
function buildCasesFromTables(displayFile: string, casesTable: Table, stepsTable: Table, sheetNames: boolean): TestCase[] {
  const casesWhere = { file: displayFile, sheet: sheetNames ? casesTable.name : undefined }
  const stepsWhere = { file: displayFile, sheet: sheetNames ? stepsTable.name : undefined }
  const caseColumns = mapColumns(casesTable, CASE_COLUMNS, CASE_REQUIRED, casesWhere)
  const stepColumns = mapColumns(stepsTable, STEP_COLUMNS, STEP_REQUIRED, stepsWhere)
  const locationOf = (sheet: string | undefined, row: number) => (sheet ? `sheet ${sheet}, dòng ${row}` : `dòng ${row}`)

  const cases: TestCase[] = []
  const byId = new Map<string, TestCase>()
  for (const row of casesTable.rows) {
    const fields: CaseFields = {}
    for (const field of Object.keys(caseColumns) as CaseField[]) {
      fields[field] = row.cells[caseColumns[field] as number] ?? ''
    }
    const testCase = buildCase(
      fields,
      { ...casesWhere, row: row.row, problem: '' },
      { file: displayFile, location: locationOf(casesWhere.sheet, row.row) },
      (field) => casesTable.header[caseColumns[field] as number] ?? CASE_COLUMNS[field].label
    )
    cases.push(testCase)
    // Trùng ID: giữ cả 2 để validate.ts báo; đưa step vào case đầu tiên.
    if (!byId.has(testCase.id)) {
      byId.set(testCase.id, testCase)
    }
  }

  let lastId = ''
  for (const row of stepsTable.rows) {
    const fields: StepFields = {}
    for (const field of Object.keys(stepColumns) as StepField[]) {
      fields[field] = row.cells[stepColumns[field] as number] ?? ''
    }
    // Mã case trống → thuộc case của dòng trên (tester hay gộp ô trong Excel).
    let id = asString(fields.id)
    if (!id) {
      id = lastId
    }
    if (!id) {
      throw new TestCaseFormatError({
        ...stepsWhere,
        row: row.row,
        column: STEP_COLUMNS.id.label,
        problem: 'Dòng step đầu tiên chưa ghi Mã case',
        fix: 'Điền Mã case ở cột đầu (các dòng tiếp theo cùng case có thể để trống)'
      })
    }
    lastId = id
    const owner = byId.get(id)
    if (!owner) {
      throw new TestCaseFormatError({
        ...stepsWhere,
        row: row.row,
        column: STEP_COLUMNS.id.label,
        problem: `Step thuộc case "${id}" nhưng sheet cases không có case này`,
        fix: `Thêm case "${id}" vào sheet cases hoặc sửa lại Mã case ở dòng này (case đang có: ${[...byId.keys()].slice(0, 10).join(', ') || 'chưa có'})`
      })
    }
    owner.steps.push(
      buildStep(
        fields,
        owner.steps.length + 1,
        { ...stepsWhere, row: row.row, problem: '' },
        { file: displayFile, location: locationOf(stepsWhere.sheet, row.row) },
        (field) => stepsTable.header[stepColumns[field] as number] ?? STEP_COLUMNS[field].label
      )
    )
  }
  return cases
}

/** Khoá phụ được phép trong YAML (ghi chú của tester), không phải cột. */
const YAML_EXTRA_KEYS = ['ghi chu', 'note', 'notes', 'comment', 'mo ta']

/** YAML: list case (mỗi case có steps) → TestCase[]. */
function buildCasesFromYaml(displayFile: string, items: RawCaseItem[]): TestCase[] {
  const pick = <F extends string>(
    raw: RawItem,
    columns: Record<F, { label: string; aliases: string[] }>,
    what: string
  ): Partial<Record<F, unknown>> => {
    const fields: Partial<Record<F, unknown>> = {}
    for (const [key, value] of Object.entries(raw.fields)) {
      const field = fieldOfHeader(key, columns)
      if (field !== undefined) {
        fields[field] = value
        continue
      }
      if (YAML_EXTRA_KEYS.includes(normalizeKey(key))) {
        continue
      }
      // Khoá lạ: thường do gõ sai tên, hoặc giá trị có dấu phẩy trong dạng { } bị YAML cắt đôi.
      const labels = (Object.values(columns) as { label: string; aliases: string[] }[]).map((column) => `${column.label} (${column.aliases[1] ?? column.aliases[0]})`)
      throw new TestCaseFormatError({
        file: displayFile,
        row: raw.line,
        column: key,
        problem: `Khoá "${key}" không phải cột của ${what}`,
        fix:
          `Khoá hợp lệ: ${labels.join(', ')}. ` +
          'Nếu Đối tượng/Giá trị có dấu phẩy hoặc ${…} mà viết dạng { … } thì phải đặt trong ngoặc kép, vd target: "list.cell(7, 2)"'
      })
    }
    return fields
  }
  return items.map((item) => {
    const testCase = buildCase(
      pick(item, CASE_COLUMNS, 'case'),
      { file: displayFile, row: item.line, problem: '' },
      { file: displayFile, location: `dòng ${item.line}` },
      (field) => CASE_COLUMNS[field].label.toLowerCase()
    )
    testCase.steps = item.steps.map((step, index) =>
      buildStep(
        pick(step, STEP_COLUMNS, 'bước'),
        index + 1,
        { file: displayFile, row: step.line, problem: '' },
        { file: displayFile, location: `dòng ${step.line}` },
        (field) => STEP_COLUMNS[field].label.toLowerCase()
      )
    )
    return testCase
  })
}

// ---------------------------------------------------------------- glob (đơn giản: *, ?, ** — không cần thư viện)

const SKIP_DIRS = new Set(['node_modules', '.git'])

function segmentRegex(segment: string): RegExp {
  const escaped = segment.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}

/** Tìm file theo pattern tương đối root. Trả về đường dẫn tuyệt đối, đã sort. */
export function globFiles(root: string, pattern: string): string[] {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '')
  const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.')
  const out = new Set<string>()

  const walk = (dir: string, index: number) => {
    if (index === segments.length) {
      if (fs.existsSync(dir) && fs.statSync(dir).isFile()) {
        out.add(dir)
      }
      return
    }
    const segment = segments[index]
    if (segment === '**') {
      walk(dir, index + 1)
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return
      }
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name), index)
        }
      }
      return
    }
    if (!/[*?[]/.test(segment)) {
      walk(path.join(dir, segment), index + 1)
      return
    }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      return
    }
    const regex = segmentRegex(segment)
    const last = index === segments.length - 1
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!regex.test(entry.name)) {
        continue
      }
      if (last ? entry.isFile() : entry.isDirectory()) {
        walk(path.join(dir, entry.name), index + 1)
      }
    }
  }

  walk(path.isAbsolute(normalized) ? path.parse(normalized).root : root, 0)
  return [...out].sort()
}

function globMany(root: string, patterns: string[]): string[] {
  const out = new Set<string>()
  for (const pattern of patterns ?? []) {
    for (const file of globFiles(root, pattern)) {
      out.add(file)
    }
  }
  return [...out].sort()
}

function relativeDisplay(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/')
}

// ---------------------------------------------------------------- danh sách file test case

export type TestCaseSource = {
  /** Đường dẫn tuyệt đối file chính (.xlsx / .yaml / .cases.csv). */
  file: string
  /** Đường dẫn hiển thị, tương đối projects/<p>/ (= TestCaseFile.file). */
  display: string
  kind: 'xlsx' | 'yaml' | 'csv'
  /** CSV: file *.steps.csv đi kèm. */
  stepsFile?: string
}

/** Liệt kê file test case theo config.test_cases (CSV ghép cặp *.cases.csv + *.steps.csv). */
export function listTestCaseSources(input: LoaderInput): TestCaseSource[] {
  const files = globMany(input.root, input.config.test_cases)
  const sources: TestCaseSource[] = []
  for (const file of files) {
    const lower = file.toLowerCase()
    const display = relativeDisplay(input.root, file)
    if (lower.endsWith('.xlsx')) {
      sources.push({ file, display, kind: 'xlsx' })
    } else if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      sources.push({ file, display, kind: 'yaml' })
    } else if (lower.endsWith('.steps.csv')) {
      continue // đi kèm file .cases.csv
    } else if (lower.endsWith('.cases.csv')) {
      const stepsFile = file.slice(0, -'.cases.csv'.length) + '.steps.csv'
      if (!fs.existsSync(stepsFile)) {
        throw new TestCaseFormatError({
          file: display,
          problem: `Thiếu file steps đi kèm: ${path.basename(stepsFile)}`,
          fix: 'Test case CSV gồm 2 file cùng tên: <tên>.cases.csv (danh sách case) và <tên>.steps.csv (các bước)'
        })
      }
      sources.push({ file, display, kind: 'csv', stepsFile })
    } else if (lower.endsWith('.csv')) {
      throw new TestCaseFormatError({
        file: display,
        problem: 'File CSV không theo quy ước tên',
        fix: 'Đặt tên <tên>.cases.csv (sheet cases) + <tên>.steps.csv (sheet steps), vd login.cases.csv + login.steps.csv'
      })
    } else if (lower.endsWith('.xls')) {
      throw new TestCaseFormatError({ file: display, problem: 'Không hỗ trợ .xls (Excel cũ)', fix: 'Lưu lại file dưới dạng .xlsx' })
    }
  }
  return sources
}

function findSheet(tables: Table[], name: string): Table | undefined {
  return tables.find((table) => table.name.trim().toLowerCase() === name)
}

async function parseSource(source: TestCaseSource): Promise<TestCaseFile> {
  if (source.kind === 'xlsx') {
    const tables = await wrapFormatError(source.display, () => readXlsxTables(source.file))
    const casesTable = findSheet(tables, 'cases')
    const stepsTable = findSheet(tables, 'steps')
    if (!casesTable || !stepsTable) {
      throw new TestCaseFormatError({
        file: source.display,
        sheet: !casesTable ? 'cases' : 'steps',
        problem: `Thiếu sheet "${!casesTable ? 'cases' : 'steps'}" (file đang có sheet: ${tables.map((table) => table.name).join(', ')})`,
        fix: 'File Excel phải có đúng 2 sheet tên "cases" và "steps" (không phân biệt hoa/thường)'
      })
    }
    return { file: source.display, cases: buildCasesFromTables(source.display, casesTable, stepsTable, true) }
  }
  return parseSourceSync(source)
}

function parseSourceSync(source: TestCaseSource): TestCaseFile {
  if (source.kind === 'yaml') {
    const items = wrapFormatErrorSync(source.display, () => readYamlCases(source.file))
    return { file: source.display, cases: buildCasesFromYaml(source.display, items) }
  }
  if (source.kind === 'csv') {
    const casesTable = wrapFormatErrorSync(source.display, () => readCsvTable(source.file, 'cases'))
    const stepsDisplay = relativeDisplay(path.dirname(source.file), source.stepsFile as string)
    const stepsTable = wrapFormatErrorSync(stepsDisplay, () => readCsvTable(source.stepsFile as string, 'steps'))
    return { file: source.display, cases: buildCasesFromTables(source.display, casesTable, stepsTable, false) }
  }
  throw new Error(
    `File Excel ${source.display} chưa được nạp (chỉ đọc được ở chế độ async). ` +
      'Chạy qua "npm run test" (CLI sẽ nạp Excel và ghi cache .generated/) thay vì gọi playwright trực tiếp.'
  )
}

async function wrapFormatError<T>(display: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    throw toFormatError(display, error)
  }
}

function wrapFormatErrorSync<T>(display: string, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    throw toFormatError(display, error)
  }
}

function toFormatError(display: string, error: unknown): Error {
  if (error instanceof TestCaseFormatError) {
    return error
  }
  return new TestCaseFormatError({ file: display, problem: error instanceof Error ? error.message : String(error) })
}

// ---------------------------------------------------------------- API nạp test case

/** Đọc toàn bộ test case (Excel/YAML/CSV) theo config.test_cases. */
export async function loadTestCases(input: LoaderInput): Promise<TestCaseFile[]> {
  const out: TestCaseFile[] = []
  for (const source of listTestCaseSources(input)) {
    out.push(await parseSource(source))
  }
  return out
}

type CasesCache = {
  version: 1
  project: string
  generatedAt: string
  /** display path → mtimeMs của file nguồn lúc ghi cache (CSV: max của 2 file). */
  sources: Record<string, number>
  files: TestCaseFile[]
}

/** Gốc repo e2e-base (nơi có .generated/). */
const BASE_ROOT = path.resolve(__dirname, '../../..')

/** .generated/<project>/cases.json */
export function casesCachePath(input: LoaderInput): string {
  return path.join(BASE_ROOT, '.generated', input.config.name, 'cases.json')
}

function sourceMtime(source: TestCaseSource): number {
  const main = fs.statSync(source.file).mtimeMs
  const steps = source.stepsFile ? fs.statSync(source.stepsFile).mtimeMs : 0
  return Math.max(main, steps)
}

function readCache(input: LoaderInput): CasesCache | null {
  const file = casesCachePath(input)
  if (!fs.existsSync(file)) {
    return null
  }
  try {
    const cache = JSON.parse(fs.readFileSync(file, 'utf8')) as CasesCache
    return cache && cache.version === 1 && Array.isArray(cache.files) ? cache : null
  } catch {
    return null
  }
}

/** Ghi cache để loadTestCasesSync đọc được Excel. CLI/playwright.config gọi sau loadTestCases. */
export function writeCasesCache(input: LoaderInput, files: TestCaseFile[]): string {
  const sources: Record<string, number> = {}
  for (const source of listTestCaseSources(input)) {
    sources[source.display] = sourceMtime(source)
  }
  const cache: CasesCache = {
    version: 1,
    project: input.config.name,
    generatedAt: new Date().toISOString(),
    sources,
    files
  }
  const file = casesCachePath(input)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(cache, null, 2), 'utf8')
  return file
}

/**
 * Bản đồng bộ cho keyword.spec.ts: từng file nguồn còn khớp mtime trong cache → lấy từ cache;
 * file YAML/CSV đổi → parse lại; file Excel đổi mà chưa có cache mới → báo lỗi chạy qua CLI.
 */
export function loadTestCasesSync(input: LoaderInput): TestCaseFile[] {
  const cache = readCache(input)
  const cachedByFile = new Map<string, TestCaseFile>()
  for (const file of cache?.files ?? []) {
    cachedByFile.set(file.file, file)
  }
  const out: TestCaseFile[] = []
  for (const source of listTestCaseSources(input)) {
    const cached = cachedByFile.get(source.display)
    const fresh = cached && cache?.sources[source.display] === sourceMtime(source)
    out.push(fresh ? (cached as TestCaseFile) : parseSourceSync(source))
  }
  return out
}

/** Gộp mọi case của mọi file thành 1 mảng (giữ thứ tự file → dòng). */
export function flattenCases(files: TestCaseFile[]): TestCase[] {
  return files.flatMap((file) => file.cases)
}

// ---------------------------------------------------------------- elements / data

const ELEMENT_KEYS = ['css', 'xpath', 'text', 'role', 'name', 'label', 'placeholder', 'testid', 'within', 'nth'] as const
const ELEMENT_LOCATOR_KEYS = ['css', 'xpath', 'text', 'role', 'label', 'placeholder', 'testid'] as const

/** Gộp elements/*.yaml → { màn: { phần_tử: định nghĩa } }; trùng phần tử giữa 2 file → lỗi. */
export function loadElements(input: LoaderInput): ElementDictionary {
  const dict: ElementDictionary = {}
  const origin = new Map<string, string>()
  for (const file of globMany(input.root, input.config.elements)) {
    const display = relativeDisplay(input.root, file)
    const screens = wrapFormatErrorSync(display, () => readYamlObject(file))
    for (const [screen, defs] of Object.entries(screens)) {
      if (defs === null || typeof defs !== 'object' || Array.isArray(defs)) {
        throw new TestCaseFormatError({
          file: display,
          problem: `Màn "${screen}" phải chứa danh sách phần tử dạng "tên: css" hoặc "tên: { css: … }"`,
          fix: 'Xem mẫu elements/example.yaml của template'
        })
      }
      dict[screen] ??= {}
      for (const [name, def] of Object.entries(defs as Record<string, unknown>)) {
        const key = `${screen}.${name}`
        const previous = origin.get(key)
        if (previous && previous !== display) {
          throw new TestCaseFormatError({
            file: display,
            problem: `Phần tử "${key}" đã được khai trong ${previous}`,
            fix: 'Mỗi phần tử chỉ khai 1 lần; đổi tên hoặc xoá bớt'
          })
        }
        dict[screen][name] = checkElementDef(display, key, def)
        origin.set(key, display)
      }
    }
  }
  return dict
}

function checkElementDef(display: string, key: string, def: unknown): ElementDef {
  if (typeof def === 'string') {
    if (!def.trim()) {
      throw new TestCaseFormatError({ file: display, problem: `Phần tử "${key}" là chuỗi rỗng`, fix: 'Điền CSS selector, vd "#email"' })
    }
    return def
  }
  if (def === null || typeof def !== 'object' || Array.isArray(def)) {
    throw new TestCaseFormatError({
      file: display,
      problem: `Phần tử "${key}" phải là chuỗi CSS hoặc object { css | xpath | text | role+name | label | placeholder | testid, within?, nth? }`,
      fix: 'Vd  submit: { role: button, name: "Đăng nhập" }'
    })
  }
  const object = def as Record<string, unknown>
  for (const field of Object.keys(object)) {
    if (!(ELEMENT_KEYS as readonly string[]).includes(field)) {
      throw new TestCaseFormatError({
        file: display,
        problem: `Phần tử "${key}" có khoá lạ "${field}"`,
        fix: `Chỉ dùng: ${ELEMENT_KEYS.join(', ')}`
      })
    }
    if (field === 'nth') {
      if (!Number.isInteger(object.nth) || (object.nth as number) < 0) {
        throw new TestCaseFormatError({ file: display, problem: `"${key}.nth" phải là số nguyên ≥ 0 (0 = phần tử đầu)`, fix: 'Vd nth: 1' })
      }
    } else if (typeof object[field] !== 'string' || !(object[field] as string).trim()) {
      throw new TestCaseFormatError({ file: display, problem: `"${key}.${field}" phải là chuỗi không rỗng`, fix: `Vd ${field}: "..."` })
    }
  }
  if (!ELEMENT_LOCATOR_KEYS.some((field) => field in object)) {
    throw new TestCaseFormatError({
      file: display,
      problem: `Phần tử "${key}" chưa có cách tìm`,
      fix: `Thêm 1 trong: ${ELEMENT_LOCATOR_KEYS.join(', ')}`
    })
  }
  return object as ElementDef
}

/** Gộp data/*.yaml thành 1 object (object lồng nhau được gộp sâu; giá trị khác thì file sau thắng). */
export function loadData(input: LoaderInput): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  // E2E_DATA_EXTRA=glob1,glob2 (tương đối từ thư mục dự án): nạp SAU data/*.yaml để ghi đè
  // dữ liệu theo môi trường (vd production dùng board khác dev) mà không sửa file data chung.
  const extra = (process.env.E2E_DATA_EXTRA ?? '')
    .split(',')
    .map((glob) => glob.trim())
    .filter(Boolean)
  // globMany sắp xếp theo tên file nên phải nạp riêng 2 đợt: "data-env/…" đứng trước "data/…" theo thứ tự chữ.
  for (const file of [...globMany(input.root, input.config.data), ...globMany(input.root, extra)]) {
    const display = relativeDisplay(input.root, file)
    deepMerge(data, wrapFormatErrorSync(display, () => readYamlObject(file)))
  }
  return data
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key]
    if (isPlainObject(existing) && isPlainObject(value)) {
      deepMerge(existing, value)
    } else {
      target[key] = value
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
