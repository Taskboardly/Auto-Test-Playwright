// Port từ bộ cũ utils/report-ui.ts — hành vi giữ nguyên (chỉ đổi UI_DIR sang core/report-ui)
import fs from 'node:fs'
import path from 'node:path'
import type { ReportData } from './report-data'

/**
 * Dựng trang report (giao diện trong core/report-ui/) thành MỘT file index.html
 * tự chứa: template + React + runtime + dữ liệu của run, nhúng hết vào trong file.
 *
 * Cả thư mục report chỉ còn 2 thứ: `index.html` và `data/` (ảnh, video, file
 * đính kèm do Playwright ghi ra). Copy nguyên thư mục đi đâu cũng xem được,
 * mở bằng `file://` cũng chạy — không fetch, không gọi CDN.
 */

const UI_DIR = path.resolve(__dirname, '..', 'report-ui')

export const REPORT_PAGE_FILE = 'index.html'

/** Script nhúng vào trang, theo đúng thứ tự nạp. */
const RUNTIME_FILES = ['react.js', 'react-dom.js', 'support.js'] as const

/** Những file của các bản report cũ, xoá đi cho thư mục sạch. */
const LEGACY_FILES = [
  'playwright-report-goc.html',
  'bao-cao-loi.html',
  'image-slot.js',
  'react.js',
  'react-dom.js',
  'support.js'
]

/**
 * Thư mục html reporter của Playwright sinh thêm mà giao diện mới không dùng: `trace/`
 * (trace viewer, xuất hiện khi bật E2E_TRACE). Xoá để thư mục report chỉ còn index.html + data/.
 */
const LEGACY_DIRS = ['trace']

/**
 * Nhúng JS vào HTML: trình duyệt kết thúc thẻ <script> khi gặp `</script`, và
 * `<!--` làm nó chuyển sang trạng thái escape khiến thẻ đóng bị bỏ qua. Trong
 * các file hiện tại không có 2 chuỗi này; nếu sau này có thì dừng ngay để khỏi
 * sinh ra report vỡ mà không ai biết.
 */
function inlineScript(name: string, source: string): string {
  if (/<\/script|<!--/i.test(source)) {
    throw new Error(
      `report-ui/${name} chứa "</script" hoặc "<!--" nên không nhúng thẳng vào HTML được.`
    )
  }
  return `<script>${source}</script>`
}

export function renderReportPage(data: ReportData): string {
  let html = fs.readFileSync(path.join(UI_DIR, 'template.html'), 'utf8')

  for (const name of RUNTIME_FILES) {
    const source = fs.readFileSync(path.join(UI_DIR, name), 'utf8')
    html = html.replace(`<script src="./${name}"></script>`, () => inlineScript(name, source))
  }

  // Nhúng vào <script> nên phải chặn "</script>" và 2 ký tự xuống dòng mà JSON
  // cho phép nhưng JS thì không (U+2028/U+2029).
  const json = JSON.stringify(data).replace(
    /[<\u2028\u2029]/g,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')
  )

  return html.replace(
    '<!--__REPORT_DATA__-->',
    () =>
      // __resources có giá trị thì runtime không fetch lại chính trang
      // (fetch ở origin file:// bị Chrome chặn).
      '<script>window.__resources = window.__resources || {};' +
      `window.__REPORT_DATA = ${json}</script>`
  )
}

/**
 * Ghi index.html theo giao diện mới, đè luôn report gốc của Playwright, và dọn
 * các file thừa của bản cũ. Trả về false khi thư mục chưa có report.
 */
export function writeReportPage(reportDir: string, data: ReportData): boolean {
  if (!fs.existsSync(reportDir)) {
    return false
  }
  const html = renderReportPage(data)
  for (const name of LEGACY_FILES) {
    fs.rmSync(path.join(reportDir, name), { force: true })
  }
  for (const name of LEGACY_DIRS) {
    fs.rmSync(path.join(reportDir, name), { recursive: true, force: true })
  }
  fs.writeFileSync(path.join(reportDir, REPORT_PAGE_FILE), html, 'utf8')
  return true
}
