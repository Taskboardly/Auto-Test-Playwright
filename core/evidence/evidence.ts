// Port từ bộ cũ utils/evidence.ts — hành vi giữ nguyên. Khác bộ cũ: đường dẫn lấy từ
// ./paths.ts (evidence/<project>/<run>/<case>/<viewport>/z<zoom>/screenshots) và ẩn con trỏ giả lúc chụp.
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { caseIdFromTitle, sanitizeFileName } from '../report/case-id'
import { caseDirs } from './paths'
import { CURSOR_OVERLAY_SELECTOR, isCursorEnabled } from './cursor'
import { scrollLocatorIntoVideoView } from './video'
import { evidenceLabels, stepBadgeText } from './evidence-labels'
import { setVideoCaption, VIDEO_CAPTION_ATTRIBUTE } from './video-caption'

export { caseIdFromTitle, sanitizeFileName }

const overlayAttribute = 'data-e2e-evidence-highlight'
const targetAttribute = 'data-e2e-evidence-target'

// Step numbering per test (testId + retry), so evidence files sort in
// the order they were captured: 01_..., 02_..., 03_...
const stepCounters = new Map<string, number>()

export type EvidenceStatus = 'PASS' | 'FAIL'

export type EvidenceOptions = {
  /** Draw highlight boxes around these locators before capturing. */
  locators?: Locator[]
  /** Capture the whole page (default) or only the viewport. */
  fullPage?: boolean
  /**
   * Append _PASS/_FAIL to the file name AND colors the evidence accordingly:
   * green (PASS) or red (FAIL) highlight boxes, or — when no locators are
   * given — a colored border frame around the whole page. Omit for a
   * neutral step shot (highlighted green — reaching that line means
   * everything checked so far passed).
   */
  status?: EvidenceStatus
  /**
   * Chữ mô tả hiện trên badge đè lên ảnh/video — viết tiếng Việt có dấu thoải
   * mái. Bỏ trống thì lấy luôn `name`, nhưng `name` phải là slug đặt tên file
   * nên thường không dấu. Tên file KHÔNG đổi theo mô tả này.
   */
  description?: string
  /**
   * Số bước in trên badge/thanh mô tả ("Bước 16"). Mặc định = số thứ tự ảnh (NN trong tên file).
   * Keyword-driven truyền số bước trong sheet để ảnh, docx và steps.log cùng 1 số
   * (có bước không chụp ảnh thì số thứ tự ảnh lệch số bước). Tên file KHÔNG đổi theo giá trị này.
   */
  stepLabel?: string
}

const STATUS_COLOR: Record<EvidenceStatus, string> = {
  PASS: '#16a34a',
  FAIL: '#dc2626'
}

/**
 * Thư mục cell của case: evidence/<project>/<runId>/<caseId>/<viewportKey>/z<zoom>.
 * File đính kèm (attachFileEvidence) nằm ngay đây; ảnh/.txt nằm trong screenshots/.
 */
export function caseDirFor(testInfo: TestInfo): string {
  return caseDirs(testInfo).root
}

/** Thư mục ảnh của case: <cell>/screenshots. */
export function screenshotsDirFor(testInfo: TestInfo): string {
  return caseDirs(testInfo).screenshots
}

/**
 * Ẩn/hiện con trỏ giả (không cho lọt vào ảnh chụp). Best-effort, page đóng cũng không lỗi.
 * Dùng `visibility` chứ KHÔNG dùng `display:none`: display:none huỷ CSS animation của gợn tròn click,
 * hiện lại là animation chạy từ đầu → video thấy "click ma" tại vị trí cũ sau mỗi lần chụp ảnh.
 */
async function toggleCursor(page: Page, visible: boolean): Promise<void> {
  if (!isCursorEnabled()) {
    return
  }
  await page
    .evaluate(
      ({ selector, show }) => {
        document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
          element.style.visibility = show ? '' : 'hidden'
        })
      },
      { selector: CURSOR_OVERLAY_SELECTOR, show: visible }
    )
    .catch(() => {})
}

/**
 * Ẩn thanh mô tả video lúc chụp ảnh: thanh là `position: fixed` nên lọt vào ảnh che header,
 * còn ảnh fullPage sau khi cuộn thì thanh nằm giữa ảnh. Ẩn rồi badge bước được vẽ thay thế
 * (paintHighlights/paintPageBorder coi thanh đang ẩn là không có). Video vẫn giữ thanh.
 */
async function toggleCaption(page: Page, visible: boolean): Promise<void> {
  await page
    .evaluate(
      ({ attribute, show }) => {
        document.querySelectorAll<HTMLElement>(`[${attribute}]`).forEach((element) => {
          element.style.visibility = show ? '' : 'hidden'
        })
      },
      { attribute: VIDEO_CAPTION_ATTRIBUTE, show: visible }
    )
    .catch(() => {})
}

function counterKey(testInfo: TestInfo): string {
  return `${testInfo.testId}#${testInfo.retry}`
}

/** Số thứ tự ảnh KẾ TIẾP (chưa tiêu). Chỉ `commitStepNumber` sau khi ghi file thành công. */
function peekStepNumber(testInfo: TestInfo): number {
  return (stepCounters.get(counterKey(testInfo)) || 0) + 1
}

/** Tiêu số thứ tự vừa dùng — gọi sau khi file đã ghi, để lần chụp hỏng không để lại "lỗ" trong dãy 01, 02… */
function commitStepNumber(testInfo: TestInfo, used: number): void {
  const key = counterKey(testInfo)
  if ((stepCounters.get(key) || 0) < used) {
    stepCounters.set(key, used)
  }
}

function nextStepNumber(testInfo: TestInfo): number {
  const next = peekStepNumber(testInfo)
  commitStepNumber(testInfo, next)
  return next
}

/**
 * Captures one evidence screenshot:
 * - optionally paints red highlight boxes + a title badge around `locators`;
 * - saves the image to evidence/<project>/<runId>/<caseId>/<viewport>/z<zoom>/screenshots/NN_<name>[_PASS|_FAIL].jpg;
 * - attaches the same image to the Playwright HTML report.
 *
 * Returns the absolute path of the saved file.
 */
export async function captureEvidence(
  page: Page,
  testInfo: TestInfo,
  name: string,
  options: EvidenceOptions = {}
): Promise<string> {
  const { locators = [], fullPage = true, status, description, stepLabel } = options
  const color = STATUS_COLOR[status ?? 'PASS']
  // Số thứ tự ảnh xem TRƯỚC khi vẽ (badge cần "Bước 03"), nhưng chỉ tiêu sau khi ghi file xong:
  // chụp hỏng (trang chưa mở được, context bị huỷ giữa chừng) thì ảnh kế tiếp vẫn là 01.
  const stepNumber = peekStepNumber(testInfo)
  const step = String(stepNumber).padStart(2, '0')
  const caption = description?.trim() || name
  const badgeText = stepBadgeText(stepLabel?.trim() || step, caption, status)
  // Thanh mô tả dưới đáy video giữ nguyên chữ này tới bước kế tiếp.
  await setVideoCaption(page, badgeText)
  await toggleCaption(page, false)

  if (locators.length) {
    await paintHighlights(page, badgeText, caption, locators, color)
  } else if (status) {
    // No specific element to point at (vd: ảnh kết quả cuối) — vẫn cần tín
    // hiệu màu rõ ràng nên khoanh khung quanh toàn trang.
    await paintPageBorder(page, badgeText, color, fullPage)
  }

  // Con trỏ giả chỉ dành cho video — ẩn lúc chụp rồi hiện lại.
  await toggleCursor(page, false)
  try {
    const screenshot = await page.screenshot({
      type: 'jpeg',
      quality: 90,
      animations: 'disabled',
      fullPage,
      timeout: 30_000
    })

    const retryPrefix = testInfo.retry > 0 ? `retry${testInfo.retry}_` : ''
    const statusSuffix = status ? `_${status}` : ''
    const fileName = `${retryPrefix}${step}_${sanitizeFileName(name)}${statusSuffix}.jpg`
    const filePath = path.join(screenshotsDirFor(testInfo), fileName)

    fs.writeFileSync(filePath, screenshot)
    commitStepNumber(testInfo, stepNumber)
    await testInfo.attach(fileName, { body: screenshot, contentType: 'image/jpeg' })

    return filePath
  } finally {
    await toggleCursor(page, true)
    await toggleCaption(page, true)
    if (locators.length || status) {
      await removeHighlights(page)
    }
  }
}

/**
 * Saves arbitrary text (API responses, extracted PDF/Excel content, ...)
 * next to the screenshots and attaches it to the report.
 */
export async function attachTextEvidence(
  testInfo: TestInfo,
  name: string,
  content: string
): Promise<string> {
  const step = String(nextStepNumber(testInfo)).padStart(2, '0')
  const fileName = `${step}_${sanitizeFileName(name)}.txt`
  const filePath = path.join(screenshotsDirFor(testInfo), fileName)

  fs.writeFileSync(filePath, content, 'utf8')
  await testInfo.attach(fileName, { body: content, contentType: 'text/plain' })

  return filePath
}

/** Copies an already-downloaded file (Excel/PDF/ZIP export...) into the case folder. */
export async function attachFileEvidence(
  testInfo: TestInfo,
  sourcePath: string,
  name?: string
): Promise<string> {
  const step = String(nextStepNumber(testInfo)).padStart(2, '0')
  const baseName = name ? sanitizeFileName(name) + path.extname(sourcePath) : path.basename(sourcePath)
  const fileName = `${step}_${baseName}`
  const filePath = path.join(caseDirFor(testInfo), fileName)

  fs.copyFileSync(sourcePath, filePath)
  await testInfo.attach(fileName, { path: sourcePath })

  return filePath
}

async function paintHighlights(
  page: Page,
  badgeText: string,
  name: string,
  locators: Locator[],
  color: string
): Promise<void> {
  await scrollLocatorIntoVideoView(locators[0].first())

  const targetSelectors: string[] = []
  for (const [index, locator] of locators.entries()) {
    // Chờ ngắn thôi: nút vừa bấm có thể biến mất vì chuyển trang (bật video + slow_mo dễ gặp);
    // chờ đủ actionTimeout 15s rồi mới fallback làm toast/thông báo tạm thời kịp tắt trước bước kiểm tiếp theo.
    await locator.first().waitFor({ state: 'visible', timeout: 1_500 })
    const selector = await locator.first().evaluate((element, targetId) => {
      element.setAttribute('data-e2e-evidence-target', targetId)
      return `[data-e2e-evidence-target="${targetId}"]`
    }, `${Date.now()}-${index}`)
    targetSelectors.push(selector)
  }

  await page.evaluate(({ attribute, captionAttribute, badgeText, evidenceName, areaWord, selectors, highlightColor }) => {
    document.querySelectorAll(`[${attribute}]`).forEach((element) => element.remove())

    // Thanh mô tả video đang hiện thì không vẽ badge (trùng chữ); lúc chụp ảnh thanh
    // đã bị ẩn (toggleCaption) nên coi như không có → vẽ badge.
    const captionElement = document.querySelector<HTMLElement>(`[${captionAttribute}]`)
    const caption = captionElement && captionElement.style.visibility !== 'hidden' ? captionElement : null
    const captionOffset = caption ? Math.ceil(caption.getBoundingClientRect().height) : 0

    if (!caption) {
      const badge = document.createElement('div')
      badge.setAttribute(attribute, 'true')
      badge.setAttribute('aria-hidden', 'true')
      badge.textContent = badgeText
      Object.assign(badge.style, {
        position: 'absolute',
        zIndex: '2147483647',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        left: `${window.scrollX + window.innerWidth - 8}px`,
        top: `${window.scrollY + captionOffset + 8}px`,
        transform: 'translateX(-100%)',
        padding: '4px 8px',
        color: '#ffffff',
        backgroundColor: '#1d4ed8',
        borderRadius: '4px',
        fontFamily: 'Arial, sans-serif',
        fontSize: '12px',
        fontWeight: '700',
        lineHeight: '16px',
        whiteSpace: 'nowrap'
      })
      document.body.append(badge)
    }

    let highlighted = 0
    for (const selector of selectors) {
      const target = document.querySelector(selector) as HTMLElement | null
      if (!target) {
        continue
      }
      const rect = target.getBoundingClientRect()
      if (!rect.width || !rect.height) {
        continue
      }

      const highlight = document.createElement('div')
      highlight.setAttribute(attribute, 'true')
      highlight.setAttribute('aria-hidden', 'true')
      const top = rect.top + window.scrollY - 6
      const left = rect.left + window.scrollX - 6
      Object.assign(highlight.style, {
        position: 'absolute',
        zIndex: '2147483647',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        left: `${Math.max(0, left)}px`,
        top: `${Math.max(0, top)}px`,
        width: `${rect.width + 12}px`,
        height: `${rect.height + 12}px`,
        border: `3px solid ${highlightColor}`,
        borderRadius: '6px',
        boxShadow: '0 0 0 2px rgba(255, 255, 255, 0.95)'
      })

      const label = document.createElement('span')
      label.textContent = `${evidenceName} · ${areaWord} ${highlighted + 1}`
      Object.assign(label.style, {
        position: 'absolute',
        top: top > 28 ? '-26px' : '2px',
        left: '-3px',
        padding: '2px 6px',
        color: '#ffffff',
        backgroundColor: highlightColor,
        borderRadius: '4px',
        fontFamily: 'Arial, sans-serif',
        fontSize: '12px',
        fontWeight: '700',
        lineHeight: '16px',
        whiteSpace: 'nowrap'
      })
      highlight.append(label)
      document.body.append(highlight)
      highlighted += 1
    }

    return highlighted
  }, {
    attribute: overlayAttribute,
    captionAttribute: VIDEO_CAPTION_ATTRIBUTE,
    badgeText,
    evidenceName: name,
    areaWord: evidenceLabels().area,
    selectors: targetSelectors,
    highlightColor: color
  })
}

/** Khoanh khung màu quanh toàn trang khi không có locator cụ thể để chỉ vào. */
async function paintPageBorder(
  page: Page,
  badgeText: string,
  color: string,
  wholePage: boolean
): Promise<void> {
  await page.evaluate(({ attribute, captionAttribute, badgeText: text, borderColor, wholePage: full }) => {
    document.querySelectorAll(`[${attribute}]`).forEach((element) => element.remove())

    const captionElement = document.querySelector<HTMLElement>(`[${captionAttribute}]`)
    const caption = captionElement && captionElement.style.visibility !== 'hidden' ? captionElement : null
    const captionOffset = caption ? Math.ceil(caption.getBoundingClientRect().height) : 0

    const border = document.createElement('div')
    border.setAttribute(attribute, 'true')
    border.setAttribute('aria-hidden', 'true')
    // Khung viền phải khớp đúng vùng sắp chụp:
    // - chụp cả trang (fullPage): `fixed` chỉ khoanh được 1 màn hình, phần dưới
    //   nằm ngoài khung nhìn như ảnh thừa -> dùng absolute cỡ cả trang;
    // - chụp theo màn hình: `fixed` là vừa khít.
    if (full) {
      const root = document.documentElement
      const pageWidth = Math.max(root.scrollWidth, document.body.scrollWidth, root.clientWidth)
      const pageHeight = Math.max(root.scrollHeight, document.body.scrollHeight, root.clientHeight)
      // Body có margin thì gốc toạ độ absolute lệch đúng bằng margin -> bù lại.
      const bodyBox = document.body.getBoundingClientRect()
      Object.assign(border.style, {
        position: 'absolute',
        top: `${-(bodyBox.top + window.scrollY)}px`,
        left: `${-(bodyBox.left + window.scrollX)}px`,
        width: `${pageWidth}px`,
        height: `${pageHeight}px`
      })
    } else {
      Object.assign(border.style, { position: 'fixed', inset: '0' })
    }
    Object.assign(border.style, {
      zIndex: '2147483647',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      border: `10px solid ${borderColor}`
    })
    document.body.append(border)

    // Có thanh mô tả (đang quay video) thì khỏi vẽ badge trùng nội dung.
    if (caption) {
      return
    }

    const badge = document.createElement('div')
    badge.setAttribute(attribute, 'true')
    badge.setAttribute('aria-hidden', 'true')
    badge.textContent = text
    // Ảnh fullPage: badge `fixed` sẽ nằm ở vị trí cuộn hiện tại (giữa ảnh) → đặt absolute
    // ở góc trên cùng của trang, cùng gốc toạ độ với khung viền.
    const badgeBox = document.body.getBoundingClientRect()
    Object.assign(badge.style, full
      ? {
          position: 'absolute',
          top: `${-(badgeBox.top + window.scrollY) + captionOffset + 10}px`,
          left: `${-(badgeBox.left + window.scrollX) + 10}px`
        }
      : { position: 'fixed', top: `${captionOffset + 10}px`, left: '10px' })
    Object.assign(badge.style, {
      zIndex: '2147483647',
      pointerEvents: 'none',
      padding: '6px 12px',
      color: '#ffffff',
      backgroundColor: borderColor,
      borderRadius: '4px',
      fontFamily: 'Arial, sans-serif',
      fontSize: '14px',
      fontWeight: '700',
      lineHeight: '18px',
      whiteSpace: 'nowrap'
    })
    document.body.append(badge)
  }, {
    attribute: overlayAttribute,
    captionAttribute: VIDEO_CAPTION_ATTRIBUTE,
    badgeText,
    borderColor: color,
    wholePage
  })
}

async function removeHighlights(page: Page): Promise<void> {
  await page.evaluate(({ attribute, evidenceTargetAttribute }) => {
    document.querySelectorAll(`[${attribute}]`).forEach((element) => element.remove())
    document.querySelectorAll(`[${evidenceTargetAttribute}]`).forEach((element) => {
      element.removeAttribute(evidenceTargetAttribute)
    })
  }, {
    attribute: overlayAttribute,
    evidenceTargetAttribute: targetAttribute
  }).catch(() => {
    // The page may already be closed/navigated away; highlights are best-effort.
  })
}
