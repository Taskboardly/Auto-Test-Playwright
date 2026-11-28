// Port từ bộ cũ utils/case-report.ts — hành vi giữ nguyên
import type { TestInfo } from '@playwright/test'

/**
 * Hai annotation mà spec/fixture gắn vào case để giao diện report đọc lại:
 *
 * - `expected` — kỳ vọng theo sheet test case, hiện ở cột KỲ VỌNG (THEO SPEC).
 * - `url` — URL màn hình lúc case kết thúc, hiện ở mục MÀN HÌNH KIỂM THỬ.
 *
 * Reporter đọc 2 annotation này trong core/reporters/case-summary.reporter.ts.
 */

/** Annotation type dùng để spec khai báo expected bằng lời văn của sheet QA. */
export const EXPECTED_ANNOTATION = 'expected'

/** Annotation lưu URL màn hình lúc case kết thúc. */
export const URL_ANNOTATION = 'url'

/**
 * Annotation ghi FILE TEST CASE gốc của case keyword-driven (`<file>|<vị trí>`, vd
 * `projects/demo/test-cases/cases.xlsx|sheet cases, dòng 5`). Mọi case keyword đều nằm trong
 * core/runner/keyword.spec.ts nên report/summary/csv dùng annotation này làm cột "File test"
 * thay cho test.location (spec TS / setup không có annotation thì vẫn dùng test.location).
 */
export const SOURCE_ANNOTATION = 'source'

/** Mô tả cho SOURCE_ANNOTATION từ `TestCase.source`. */
export function sourceAnnotation(source: { file: string; location: string }): { type: string; description: string } {
  return { type: SOURCE_ANNOTATION, description: source.location ? `${source.file}|${source.location}` : source.file }
}

/** Tách ngược SOURCE_ANNOTATION → { file, line } (line = số đầu tiên trong vị trí, vd "dòng 5" → 5; không có → 0). */
export function parseSourceAnnotation(description: string | undefined): { file: string; line: number } | null {
  if (!description) {
    return null
  }
  const [file, location = ''] = description.split('|')
  if (!file) {
    return null
  }
  const match = location.match(/(\d+)\s*$/)
  return { file, line: match ? Number(match[1]) : 0 }
}

/**
 * Khai báo kết quả mong đợi theo sheet test case. Gọi ở đầu case:
 *
 *   test('TC-001 | ...', async ({ page }, testInfo) => {
 *     expectedResult(testInfo, 'Nút gửi hiển thị đúng nhãn khi loại nội dung = 3')
 *
 * Không gọi cũng không sao: cột KỲ VỌNG sẽ tự suy ra từ assertion bị fail.
 */
export function expectedResult(testInfo: TestInfo, description: string): void {
  testInfo.annotations.push({ type: EXPECTED_ANNOTATION, description })
}
