// Port từ bộ cũ utils/case-id.ts — hành vi giữ nguyên
/**
 * Shared between core/evidence/evidence.ts (writes the evidence folders) and
 * core/reporters/case-summary.reporter.ts (writes evidence_dir into results.csv).
 * Both MUST derive identical folder names from a test title.
 */

export function sanitizeFileName(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
}

/**
 * "TC-CMS-001 | Đăng nhập thành công" -> "TC-CMS-001".
 * Falls back to a sanitized slug of the whole title when no case ID prefix exists.
 */
export function caseIdFromTitle(title: string): string {
  const beforePipe = title.split('|')[0]?.trim() || title.trim()
  if (/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(beforePipe)) {
    return beforePipe
  }
  return sanitizeFileName(title).slice(0, 80) || 'unnamed-case'
}
