// Port từ bộ cũ utils/video-caption.ts — hành vi giữ nguyên
import type { Page, TestInfo } from '@playwright/test'
import { isVideoCaptureEnabled } from './video'

/**
 * Thanh mô tả chạy SUỐT video evidence: một dải cố định dưới đáy trang ghi
 * "đang làm gì", cập nhật theo từng bước nên xem lại video là hiểu ngay,
 * không cần mở spec ra đối chiếu.
 *
 * Khác với badge của core/evidence/evidence.ts — badge chỉ hiện đúng lúc chụp
 * ảnh rồi bị xoá, còn thanh này ở lại tới khi bước sau ghi đè.
 *
 * - Thanh nằm ở ĐỈNH viewport: video của Playwright cắt mất khoảng 8% đáy
 *   viewport, đặt ở `bottom: 0` thì có trong ảnh chụp nhưng KHÔNG lọt vào video.
 * - Chỉ bật khi có quay video (E2E_VIDEO khác off) để không đụng vào DOM ở
 *   những lần chạy bình thường.
 * - Chuyển trang là DOM mất sạch, nên phải vẽ lại ở mỗi `domcontentloaded`.
 * - `aria-hidden="true"` + `pointer-events: none`: không lọt vào locator của
 *   spec, không chặn click.
 */

export const VIDEO_CAPTION_ATTRIBUTE = 'data-e2e-video-caption'

/** Chữ đang hiện của từng page — để vẽ lại sau khi chuyển trang. */
const captions = new WeakMap<Page, string>()

async function paintCaption(page: Page): Promise<void> {
  const text = captions.get(page)
  if (!text || page.isClosed()) {
    return
  }
  try {
    await page.evaluate(
      ({ attribute, caption }) => {
        const existing = document.querySelector(`[${attribute}]`)
        const bar = (existing as HTMLElement | null) ?? document.createElement('div')
        if (!existing) {
          bar.setAttribute(attribute, 'true')
          bar.setAttribute('aria-hidden', 'true')
          Object.assign(bar.style, {
            position: 'fixed',
            left: '0',
            right: '0',
            top: '0',
            zIndex: '2147483646',
            pointerEvents: 'none',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 16px',
            backgroundColor: 'rgba(17, 24, 39, 0.92)',
            borderBottom: '3px solid #2563eb',
            color: '#ffffff',
            fontFamily: 'Arial, sans-serif',
            fontSize: '16px',
            fontWeight: '700',
            lineHeight: '20px',
            textAlign: 'left'
          })
          const dot = document.createElement('span')
          dot.setAttribute('data-role', 'dot')
          Object.assign(dot.style, {
            flex: '0 0 auto',
            width: '10px',
            height: '10px',
            borderRadius: '50%',
            backgroundColor: '#ef4444'
          })
          const label = document.createElement('span')
          label.setAttribute('data-role', 'text')
          bar.append(dot, label)
          document.body.append(bar)
        }
        const label = bar.querySelector('[data-role="text"]')
        if (label) {
          label.textContent = caption
        }
      },
      { attribute: VIDEO_CAPTION_ATTRIBUTE, caption: text }
    )
  } catch {
    // Trang đang chuyển/đã đóng — lần domcontentloaded sau sẽ vẽ lại.
  }
}

/**
 * Gắn thanh mô tả vào page và đặt dòng đầu tiên là tên case.
 * Gọi TRƯỚC khi test chạy (xem core/fixtures/base.fixture.ts).
 */
export async function installVideoCaption(page: Page, testInfo: TestInfo): Promise<void> {
  if (!isVideoCaptureEnabled()) {
    return
  }
  captions.set(page, testInfo.title)
  page.on('domcontentloaded', () => {
    void paintCaption(page)
  })
  await paintCaption(page)
}

/** Đổi chữ đang chạy dưới đáy video. Không quay video thì không làm gì. */
export async function setVideoCaption(page: Page, text: string): Promise<void> {
  if (!isVideoCaptureEnabled() || !text.trim()) {
    return
  }
  captions.set(page, text.trim())
  await paintCaption(page)
}
