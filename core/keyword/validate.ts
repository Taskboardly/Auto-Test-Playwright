/**
 * Kiểm tra bộ test case + từ điển + config TRƯỚC khi chạy (CLI gọi; DESIGN §7).
 * Trả về danh sách lỗi tiếng Việt dễ hiểu; có lỗi mức "error" thì CLI không chạy.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { ElementDictionary, ResolvedProject, Step, TestCase, TestCaseFile } from '../config/types'
import { dictRefError, parseDictRef } from './elements'
import { KEYWORDS, KEYWORD_NAMES, normalizeKeyword, suggestKeywords } from './keywords'
import { loadElements } from './loaders'

/** Kiểu này chưa có trong core/config/types.ts — khai tại đây. */
export type ValidationIssue = {
  level: 'error' | 'warning'
  /** File test case (tương đối projects/<p>/) hoặc "config.yaml". */
  file: string
  /** "sheet steps, dòng 12" / "dòng 5" / "roles.admin.login.steps[2]". */
  location: string
  caseId?: string
  /** Chuyện gì sai + cách sửa (đã gộp, CLI in thẳng cột này). */
  message: string
  /** Riêng phần cách sửa. */
  hint?: string
}

type IssueAt = Pick<ValidationIssue, 'file' | 'location' | 'caseId'>

/** Dựng 1 issue; gộp cách sửa vào message để bảng lỗi CLI (chỉ in message) vẫn đủ ý. */
function issue(level: ValidationIssue['level'], at: IssueAt, message: string, hint?: string): ValidationIssue {
  return { level, ...at, message: hint ? `${message}. Sửa: ${hint}` : message, hint }
}

/**
 * Kiểm tra toàn bộ project. Không ném lỗi — trả về danh sách vấn đề.
 * `dict` bỏ trống → tự nạp elements/*.yaml của project.
 */
export function validateProject(resolved: ResolvedProject, files: TestCaseFile[], dict?: ElementDictionary): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!dict) {
    try {
      dict = loadElements({ root: resolved.root, config: resolved.config })
    } catch (error) {
      issues.push(issue('error', { file: 'elements/*.yaml', location: '' }, error instanceof Error ? error.message : String(error)))
      dict = {}
    }
  }
  const { config } = resolved
  const roles = Object.keys(config.roles ?? {})
  const droppedRoles = new Map((resolved.droppedRoles ?? []).map((item) => [item.role, item.missing]))
  const viewportKeys = Object.keys(resolved.viewports ?? {})

  // --- case trùng ID (trong và giữa các file)
  const seen = new Map<string, TestCase>()
  for (const file of files) {
    for (const testCase of file.cases) {
      const previous = seen.get(testCase.id)
      if (previous) {
        issues.push(
          issue(
            'error',
            { file: file.file, location: testCase.source.location, caseId: testCase.id },
            `Mã case "${testCase.id}" bị trùng (đã có ở ${previous.source.file}, ${previous.source.location})`,
            'Mỗi case 1 mã riêng — evidence/report gom theo mã này'
          )
        )
      } else {
        seen.set(testCase.id, testCase)
      }
    }
  }

  for (const file of files) {
    for (const testCase of file.cases) {
      const at = (location?: string): IssueAt => ({
        file: file.file,
        location: location ?? testCase.source.location,
        caseId: testCase.id
      })

      if (!testCase.steps.length) {
        issues.push(issue('error', at(), `Case "${testCase.id}" chưa có bước nào`, `Thêm các dòng step cho case này ở sheet steps (cột Mã case = ${testCase.id})`))
      }

      // --- role
      if (testCase.role && !roles.includes(testCase.role)) {
        issues.push(
          issue(
            'error',
            at(),
            `Role "${testCase.role}" không có trong config.yaml`,
            roles.length ? `Role đang khai: ${roles.join(', ')} (để trống = không đăng nhập)` : 'config.yaml chưa khai role nào — để trống cột Role hoặc thêm roles vào config'
          )
        )
      } else if (testCase.role && droppedRoles.has(testCase.role)) {
        issues.push(
          issue(
            'warning',
            at(),
            `Role "${testCase.role}" bị bỏ vì thiếu biến env ${(droppedRoles.get(testCase.role) ?? []).join(', ')} — case sẽ không chạy`,
            'Điền các biến đó vào file env của môi trường đang chọn'
          )
        )
      }

      // --- viewport / zoom ghi đè
      for (const key of testCase.viewports) {
        if (!viewportKeys.includes(key)) {
          issues.push(issue('error', at(), `Viewport "${key}" không có trong danh sách`, `Dùng tên preset hoặc custom trong config.yaml: ${viewportKeys.join(', ') || '(chưa có)'}`))
        }
      }
      for (const zoom of testCase.zooms) {
        if (!Number.isFinite(zoom) || zoom <= 0) {
          issues.push(issue('error', at(), `Zoom "${zoom}" không phải số dương`, 'Ghi các mức zoom bằng số, vd 100; 150'))
        }
      }

      // --- từng step
      const seenNo = new Set<number>()
      for (const step of testCase.steps) {
        const stepAt = at(step.source?.location)
        if (seenNo.has(step.no)) {
          issues.push(issue('warning', stepAt, `Số bước ${step.no} bị lặp trong case "${testCase.id}"`, 'Đánh số lại hoặc để trống cột Bước để tự đánh số'))
        }
        seenNo.add(step.no)
        issues.push(...validateStep(step, stepAt, dict, resolved.root))
      }
    }
  }

  // --- các bước đăng nhập trong config.yaml cũng là keyword step
  for (const role of roles) {
    const login = config.roles[role]?.login
    if (!login) {
      continue
    }
    ;(login.steps ?? []).forEach((step, index) => {
      issues.push(
        ...validateStep(
          { ...step, no: step.no ?? index + 1 },
          { file: 'config.yaml', location: `roles.${role}.login.steps[${index}]` },
          dict as ElementDictionary,
          resolved.root
        )
      )
    })
    const visible = login.success?.visible
    if (visible) {
      const ref = parseDictRef(visible)
      const error = ref ? dictRefError(ref, dict) : null
      if (error) {
        issues.push(issue('error', { file: 'config.yaml', location: `roles.${role}.login.success.visible` }, error, 'Khai phần tử này trong elements/*.yaml'))
      }
    }
  }

  return issues
}

function validateStep(step: Step, at: IssueAt, dict: ElementDictionary, root: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const keyword = normalizeKeyword(step.keyword)
  if (!keyword) {
    const suggestion = suggestKeywords(step.keyword)
    issues.push(
      issue(
        'error',
        at,
        `Keyword "${step.keyword}" không hợp lệ`,
        (suggestion.length ? `Ý bạn là ${suggestion.join(' / ')}? ` : '') + `Keyword hợp lệ: ${KEYWORD_NAMES.join(', ')}`
      )
    )
    return issues
  }
  const spec = KEYWORDS[keyword]

  if (spec.target === 'locator' && !step.target) {
    issues.push(issue('error', at, `Keyword "${keyword}" cần cột Đối tượng`, spec.help))
  }
  if (keyword === 'goto' && !step.target) {
    issues.push(issue('error', at, 'goto cần URL ở cột Đối tượng', spec.help))
  }
  if (spec.value === 'required' && !step.value) {
    issues.push(issue('error', at, `Keyword "${keyword}" cần cột Giá trị`, spec.help))
  }
  if (spec.target === 'none' && step.target) {
    issues.push(issue('warning', at, `Keyword "${keyword}" không dùng cột Đối tượng (đang ghi "${step.target}")`, spec.help))
  }
  if (spec.value === 'none' && step.value) {
    issues.push(issue('warning', at, `Keyword "${keyword}" không dùng cột Giá trị (đang ghi "${step.value}")`, spec.help))
  }

  // Đối tượng dạng màn.phần_tử phải có trong từ điển (bỏ qua khi còn ${...} chưa nội suy).
  const targets: string[] = []
  if (spec.target !== 'none' && spec.target !== 'raw' && step.target) {
    targets.push(step.target)
  }
  if (keyword === 'drag' && step.value) {
    targets.push(step.value)
  }
  for (const target of targets) {
    if (target.includes('${')) {
      continue
    }
    const ref = parseDictRef(target)
    if (!ref) {
      continue
    }
    const error = dictRefError(ref, dict)
    if (error) {
      issues.push(issue('error', at, error, `Khai "${ref.screen}.${ref.name}" trong elements/*.yaml, hoặc viết css=… / text=… ngay ở cột Đối tượng`))
    }
  }

  // File upload/attach trong data/ phải tồn tại (khi đường dẫn không chứa biến).
  if ((keyword === 'upload' || keyword === 'attach_file') && step.value && !step.value.includes('${')) {
    for (const file of step.value.split(';').map((item) => item.trim()).filter(Boolean)) {
      const exists = path.isAbsolute(file)
        ? fs.existsSync(file)
        : fs.existsSync(path.join(root, 'data', file)) || fs.existsSync(path.join(root, file))
      if (!exists) {
        issues.push(issue('warning', at, `Không thấy file "${file}" trong thư mục data/ của project`, 'Đặt file vào projects/<tên>/data/ rồi ghi tên file'))
      }
    }
  }

  return issues
}

/** Có lỗi mức error? */
export function hasErrors(issues: ValidationIssue[]): boolean {
  return issues.some((item) => item.level === 'error')
}

/** In danh sách vấn đề thành chữ (dùng khi CLI không có bảng riêng). */
export function formatIssues(issues: ValidationIssue[]): string {
  if (!issues.length) {
    return 'Không phát hiện lỗi trong test case.'
  }
  const errors = issues.filter((item) => item.level === 'error').length
  const warnings = issues.length - errors
  const lines: string[] = [`Phát hiện ${errors} lỗi, ${warnings} cảnh báo trong test case:`, '']
  issues.forEach((item, index) => {
    const tag = item.level === 'error' ? 'LỖI' : 'CẢNH BÁO'
    const where = [item.file, item.location].filter(Boolean).join(' · ')
    lines.push(`${String(index + 1).padStart(2, ' ')}. [${tag}] ${item.caseId ? `${item.caseId} — ` : ''}${item.message}`)
    lines.push(`    Ở: ${where}`)
  })
  if (errors) {
    lines.push('', 'Sửa hết các dòng [LỖI] rồi chạy lại.')
  }
  return lines.join('\n')
}
