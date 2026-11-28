// Port từ bộ cũ fixtures/base.fixture.ts — giữ nguyên hành vi cũ (thanh mô tả video, ảnh cuối
// PASS/FAIL, annotation URL) + thêm: con trỏ giả, log request, error.txt, video/trace vào thư mục case.
import fs from 'node:fs'
import path from 'node:path'
import { test as base, expect } from '@playwright/test'
import type { Browser, BrowserContextOptions, TestInfo } from '@playwright/test'
import { isConfiguredRole, loginRole } from '../runner/role-login'
import { captureEvidence } from '../evidence/evidence'
import { URL_ANNOTATION } from '../report/case-report'
import { evidenceLabels } from '../evidence/evidence-labels'
import { installVideoCaption } from '../evidence/video-caption'
import { installCursor } from '../evidence/cursor'
import { flushRequestLog, installRequestLog } from '../evidence/request-log'
import { caseDirs, caseIdFromTitle, removeEmptyCaseDirs, videoFileName } from '../evidence/paths'

export const ERROR_LOG_FILE = 'error.txt'
export const TRACE_FILE = 'trace.zip'

function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;]*m/g, '')
}

/** Chế độ video của project đang chạy (use.video có thể là chuỗi hoặc { mode, size }). */
function videoModeOf(testInfo: TestInfo): string {
  const video = testInfo.project.use.video as string | { mode?: string } | undefined
  if (!video) {
    return 'off'
  }
  return typeof video === 'string' ? video : video.mode || 'off'
}

/** Ghi log/error.txt: message + stack của mọi lỗi trong case. */
function writeErrorLog(testInfo: TestInfo, logDir: string): void {
  const errors = testInfo.errors.length ? testInfo.errors : testInfo.error ? [testInfo.error] : []
  if (!errors.length) {
    return
  }
  const blocks = errors.map((error, index) => {
    const message = stripAnsi(error.message || '')
    const stack = stripAnsi(error.stack || '')
    const body = stack.includes(message) ? stack : [message, stack].filter(Boolean).join('\n')
    return `# Lỗi ${index + 1}\n${body}`
  })
  const header = [`Case: ${testInfo.title}`, `Trạng thái: ${testInfo.status}`, `Thời điểm: ${new Date().toISOString()}`, '']
  try {
    const file = path.join(logDir, ERROR_LOG_FILE)
    // executor (keyword-driven) đã ghi chi tiết bước lỗi (bước, giá trị, nguồn, lý do không chụp được ảnh lỗi…)
    // vào cùng file → giữ lại phía dưới thay vì ghi đè mất.
    const fromExecutor = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : ''
    const tail = fromExecutor ? ['', '# Chi tiết bước lỗi', fromExecutor] : []
    fs.writeFileSync(file, header.concat(blocks, tail).join('\n') + '\n', 'utf8')
  } catch {
    // Log là phụ — không đổi kết quả test.
  }
}

// ---------------------------------------------------------------- phiên đăng nhập theo worker
// BE xoay refresh token (mỗi lần refresh cấp token mới, token cũ gửi lại sau thời gian ân hạn bị coi
// là đánh cắp → thu hồi MỌI phiên của user) thì không thể cho mọi case dùng chung 1 file
// state/<project>/<role>.json: case thứ hai trở đi gửi lại cookie cũ và cả lượt chạy bị đá về /login.
// Thay vào đó mỗi worker giữ 1 phiên riêng cho từng role, truyền tay từ case này sang case sau:
//   - đầu case : LẤY file phiên của worker ra khỏi đĩa (đọc xong xoá); chưa có thì đăng nhập mới;
//   - cuối case: case PASS → ghi lại cookie mới nhất cho case sau. Case FAIL / timeout không ghi
//     (phiên có thể đã hỏng) → case sau tự đăng nhập lại.
type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>

interface RoleSession {
  role: string
  file: string
}

const STALE_SESSION_MS = 24 * 60 * 60 * 1000

/** Cell có role → file phiên riêng của worker này (kèm pid process chính để 2 lượt chạy song song không lẫn). */
function roleSessionOf(testInfo: TestInfo): RoleSession | null {
  const shared = testInfo.project.use.storageState
  if (typeof shared !== 'string') {
    return null
  }
  const role = path.basename(shared, '.json')
  if (!isConfiguredRole(role)) {
    return null
  }
  return { role, file: path.join(path.dirname(shared), `.${role}.w${testInfo.parallelIndex}.${process.ppid}.json`) }
}

function takeRoleState(file: string): StorageState | undefined {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8')) as StorageState
    fs.rmSync(file)
    return state
  } catch {
    return undefined
  }
}

/** Dọn file phiên của các lượt chạy cũ (bị dừng giữa chừng) để thư mục state/ không phình. */
function removeStaleSessions(dir: string): void {
  try {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name)
      if (/^\..+\.w\d+\.\d+\.json$/.test(name) && Date.now() - fs.statSync(file).mtimeMs > STALE_SESSION_MS) {
        fs.rmSync(file)
      }
    }
  } catch {
    // Dọn dẹp là phụ.
  }
}

async function loginFresh(browser: Browser, testInfo: TestInfo, session: RoleSession): Promise<StorageState> {
  removeStaleSessions(path.dirname(session.file))
  const use = testInfo.project.use
  const context = await browser.newContext({
    baseURL: use.baseURL,
    locale: use.locale,
    timezoneId: use.timezoneId,
    httpCredentials: use.httpCredentials,
    ignoreHTTPSErrors: use.ignoreHTTPSErrors,
    viewport: use.viewport
  })
  if (use.actionTimeout) {
    context.setDefaultTimeout(use.actionTimeout)
  }
  if (use.navigationTimeout) {
    context.setDefaultNavigationTimeout(use.navigationTimeout)
  }
  try {
    await loginRole(await context.newPage(), testInfo, session.role)
    return await context.storageState()
  } finally {
    await context.close()
  }
}

/**
 * Base test tự làm quanh mỗi case:
 *
 * Trước: thanh mô tả video (dòng đầu = tên case), con trỏ giả (fixture `context`), log request.
 * Sau:
 * 1. Chụp ảnh màn hình cuối cùng thành screenshots/NN_ket-qua-cuoi_PASS|FAIL.jpg —
 *    case nào cũng có ít nhất 1 ảnh chứng minh PASS/FAIL kể cả khi spec quên chụp.
 *    Case SKIP (test.skip trong thân test) → KHÔNG chụp, không giữ video (không có gì để chứng minh).
 * 2. Ghi URL màn hình lúc case kết thúc thành annotation để report hiển thị
 *    "màn hình kiểm thử" và mở lại đúng chỗ lỗi.
 * 3. FAIL → log/error.txt; ghi nốt log/requests.jsonl; video → video/<caseId>_<stamp>.webm.
 *    trace.zip: Playwright chỉ ghi SAU khi context đóng nên fixture không thấy — reporter copy
 *    vào log/ ở onTestEnd (core/reporters/case-summary.reporter.ts).
 */
export const test = base.extend<{ autoFinalEvidence: void }>({
  // Phiên đăng nhập riêng của worker thay cho file state dùng chung (xem chú thích phía trên).
  storageState: async ({ storageState, browser }, use, testInfo) => {
    const session = roleSessionOf(testInfo)
    if (!session) {
      await use(storageState)
      return
    }
    await use(takeRoleState(session.file) ?? (await loginFresh(browser, testInfo, session)))
  },

  // Con trỏ giả phải gắn vào context TRƯỚC khi page được tạo (addInitScript).
  context: async ({ context }, use) => {
    await installCursor(context)
    await use(context)
  },

  autoFinalEvidence: [
    async ({ page }, use, testInfo) => {
      // Thanh mô tả chạy suốt video — dòng đầu là tên case.
      await installVideoCaption(page, testInfo)
      installRequestLog(page, testInfo)

      await use()

      // Case timeout thường kết thúc với page đã đóng — chỉ phần chụp ảnh mới
      // cần page còn sống.
      let url = ''
      try {
        url = page.isClosed() ? '' : page.url()
      } catch {
        url = ''
      }

      // test.skip(true, lý do) trong thân test → status 'skipped' (= expectedStatus): không phải PASS,
      // không chụp ảnh "ĐẠT" trên trang trắng, không giữ video.
      const skipped = testInfo.status === 'skipped'
      const passed =
        testInfo.status === undefined || testInfo.status === testInfo.expectedStatus

      // Giữ hành vi cũ (F-63/F-64): trang còn about:blank (spec fail trước goto, goto chưa commit)
      // vẫn chụp ảnh kết luận trang trắng — case nào cũng có ít nhất 1 ảnh PASS/FAIL. Chỉ SKIP mới bỏ.
      if (url && !skipped) {
        try {
          await captureEvidence(page, testInfo, 'ket-qua-cuoi', {
            // Ảnh kết quả cuối chụp đúng màn hình đang thấy, không cuộn cả trang:
            // ảnh fullPage của trang dài rất khó nhìn khi dán vào sheet QA.
            fullPage: false,
            status: passed ? 'PASS' : 'FAIL',
            description: evidenceLabels().finalResult
          })
        } catch {
          // Never let evidence capture change the test result
          // (e.g. the page crashed or the test timed out hard).
        }
      }

      if (url && url !== 'about:blank' && !skipped) {
        testInfo.annotations.push({ type: URL_ANNOTATION, description: url })
      }

      // Case PASS → truyền phiên (cookie đã xoay) cho case kế tiếp của worker này.
      const session = roleSessionOf(testInfo)
      if (session && passed && !skipped) {
        try {
          await page.context().storageState({ path: session.file })
        } catch {
          // Không ghi được → case sau tự đăng nhập lại.
        }
      }

      // --- phần mới: log + video vào thư mục case -------------------------
      // Case SKIP: không tạo thư mục; xong thì dọn thư mục rỗng (nếu có) — evidence của case SKIP
      // chỉ còn những gì thật sự được ghi (CHANGES #11).
      const dirs = caseDirs(testInfo, { mkdir: !skipped })
      if (!passed) {
        writeErrorLog(testInfo, dirs.log)
      }
      flushRequestLog(testInfo)
      if (skipped) {
        removeEmptyCaseDirs(dirs)
      }

      // Video: saveAs chỉ hoàn tất khi page đã đóng → đóng page trước rồi mới lưu.
      // retain-on-failure: chỉ giữ video khi case FAIL (Playwright cũng xoá video case PASS).
      const videoMode = videoModeOf(testInfo)
      const keepVideo = !skipped && videoMode !== 'off' && !(videoMode === 'retain-on-failure' && passed)
      if (keepVideo) {
        try {
          const video = page.video()
          if (video) {
            const target = path.join(dirs.video, videoFileName(caseIdFromTitle(testInfo.title)))
            if (!page.isClosed()) {
              await page.close()
            }
            await video.saveAs(target)
          }
        } catch {
          // Video là phụ — không đổi kết quả test.
        }
      }
    },
    { auto: true }
  ]
})

export { expect }
