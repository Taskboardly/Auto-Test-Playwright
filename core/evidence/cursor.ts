/**
 * Con trỏ chuột GIẢ cho video (DESIGN §5.1). Chỉ bật khi quay video (E2E_VIDEO ≠ off)
 * và `evidence.cursor: true` — không quay video thì mọi hàm ở đây là no-op.
 *
 * - `installCursor(context)`: addInitScript vẽ mũi tên 26px + gợn tròn khi click + viền hover.
 * - `moveMouseSmoothly(page, locator)`: đưa chuột tới giữa phần tử theo 16 bước để video thấy chuột "bay" tới.
 * - Overlay có `pointer-events:none` + `aria-hidden` nên không lọt vào locator; captureEvidence ẩn khi chụp ảnh.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { isVideoCaptureEnabled } from './video'
import { evidenceSettings } from './paths'

export const CURSOR_ATTRIBUTE = 'data-e2e-cursor'
export const CURSOR_RIPPLE_ATTRIBUTE = 'data-e2e-cursor-ripple'
export const CURSOR_HOVER_ATTRIBUTE = 'data-e2e-cursor-hover'

/** Selector gom mọi overlay con trỏ — evidence.ts dùng để ẩn lúc chụp ảnh. */
export const CURSOR_OVERLAY_SELECTOR = `[${CURSOR_ATTRIBUTE}],[${CURSOR_RIPPLE_ATTRIBUTE}],[${CURSOR_HOVER_ATTRIBUTE}]`

/** Vị trí chuột cuối cùng của từng page (toạ độ viewport). */
const lastPositions = new WeakMap<Page, { x: number; y: number }>()

/** Vị trí "nghỉ" ban đầu của con trỏ khi trang vừa mở (chưa di chuyển lần nào). */
const IDLE_POSITION = { x: 40, y: 40 }

export function isCursorEnabled(): boolean {
  if (!isVideoCaptureEnabled()) {
    return false
  }
  const settings = evidenceSettings()
  // Không có config (chạy spec lẻ) → mặc định bật như config.yaml mẫu.
  return settings ? settings.cursor !== false : true
}

/** Vị trí chuột cuối cùng đã di chuyển tới trên page (undefined = chưa di chuyển). */
export function lastCursorPosition(page: Page): { x: number; y: number } | undefined {
  return lastPositions.get(page)
}

type CursorScriptArgs = {
  cursorAttr: string
  rippleAttr: string
  hoverAttr: string
  storageKey: string
  idle: { x: number; y: number }
}

// Chạy TRONG trình duyệt ở mỗi lần điều hướng (addInitScript) — không dùng biến ngoài.
function cursorScript({ cursorAttr, rippleAttr, hoverAttr, storageKey, idle }: CursorScriptArgs): void {
  if (window.top !== window.self) {
    return // iframe dùng con trỏ của trang cha
  }
  const install = () => {
    if (!document.documentElement || document.querySelector(`[${cursorAttr}]`)) {
      return
    }
    const style = document.createElement('style')
    style.setAttribute(`${cursorAttr}-style`, 'true')
    style.textContent = `
      [${cursorAttr}]{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483646;pointer-events:none;
        margin:-3px 0 0 -2px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6));transition:left .16s linear,top .16s linear}
      [${rippleAttr}]{position:fixed;width:44px;height:44px;border-radius:50%;border:3px solid #FF1744;z-index:2147483645;
        pointer-events:none;opacity:0;transform:translate(-50%,-50%) scale(.3)}
      [${rippleAttr}].on{animation:e2e-cursor-ripple .55s ease-out forwards}
      @keyframes e2e-cursor-ripple{0%{opacity:.9;transform:translate(-50%,-50%) scale(.3)}100%{opacity:0;transform:translate(-50%,-50%) scale(1.4)}}
      [${hoverAttr}]{position:fixed;box-sizing:border-box;border:2px solid #2563eb;border-radius:4px;z-index:2147483644;
        pointer-events:none;opacity:0;transition:opacity .12s linear}
      [${hoverAttr}].on{opacity:1}`
    document.documentElement.appendChild(style)

    const cursor = document.createElement('div')
    cursor.setAttribute(cursorAttr, 'true')
    cursor.setAttribute('aria-hidden', 'true')
    cursor.innerHTML =
      '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">' +
      '<path d="M5 3l14 9-6 1.5L16.5 20l-2.6 1.2-3.5-6.4L6 19z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>' +
      '</svg>'
    const ripple = document.createElement('div')
    ripple.setAttribute(rippleAttr, 'true')
    ripple.setAttribute('aria-hidden', 'true')
    const hover = document.createElement('div')
    hover.setAttribute(hoverAttr, 'true')
    hover.setAttribute('aria-hidden', 'true')
    document.documentElement.append(cursor, ripple, hover)

    // Nhớ vị trí qua chuyển trang (cùng origin) để con trỏ không nhảy về góc.
    let last = idle
    try {
      const saved = sessionStorage.getItem(storageKey)
      if (saved) {
        last = JSON.parse(saved)
      }
    } catch {
      // sessionStorage bị chặn (origin opaque, cookie tắt) → dùng vị trí nghỉ.
    }
    cursor.style.left = `${last.x}px`
    cursor.style.top = `${last.y}px`

    document.addEventListener(
      'mousemove',
      (e) => {
        cursor.style.left = `${e.clientX}px`
        cursor.style.top = `${e.clientY}px`
        try {
          sessionStorage.setItem(storageKey, JSON.stringify({ x: e.clientX, y: e.clientY }))
        } catch {
          // bỏ qua
        }
      },
      true
    )
    document.addEventListener(
      'mousedown',
      (e) => {
        ripple.style.left = `${e.clientX}px`
        ripple.style.top = `${e.clientY}px`
        ripple.classList.remove('on')
        void ripple.offsetWidth // ép reflow để animation chạy lại
        ripple.classList.add('on')
      },
      true
    )

    let hoverTimer: ReturnType<typeof setTimeout> | undefined
    document.addEventListener(
      'mouseover',
      (e) => {
        const target = e.target as Element | null
        if (!target || !(target instanceof Element) || target === document.documentElement || target === document.body) {
          hover.classList.remove('on')
          return
        }
        const rect = target.getBoundingClientRect()
        if (!rect.width || !rect.height) {
          return
        }
        Object.assign(hover.style, {
          left: `${rect.left - 2}px`,
          top: `${rect.top - 2}px`,
          width: `${rect.width + 4}px`,
          height: `${rect.height + 4}px`
        })
        hover.classList.add('on')
        if (hoverTimer) {
          clearTimeout(hoverTimer)
        }
        hoverTimer = setTimeout(() => hover.classList.remove('on'), 300)
      },
      true
    )
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install)
  } else {
    install()
  }
}

/**
 * Gắn con trỏ giả vào MỌI page của context (kể cả tab mới/popup).
 * Gọi ở fixture `context` trước khi page được tạo. Không quay video → không làm gì.
 */
export async function installCursor(context: BrowserContext): Promise<void> {
  if (!isCursorEnabled()) {
    return
  }
  await context.addInitScript(cursorScript, {
    cursorAttr: CURSOR_ATTRIBUTE,
    rippleAttr: CURSOR_RIPPLE_ATTRIBUTE,
    hoverAttr: CURSOR_HOVER_ATTRIBUTE,
    storageKey: '__e2e_cursor_pos',
    idle: IDLE_POSITION
  } satisfies CursorScriptArgs)
}

/**
 * Đưa chuột tới giữa phần tử theo `steps` bước (video thấy chuột trượt tới, không nhảy tức thì).
 * executor gọi trước click/dblclick/hover/fill/check/select. Không quay video → return ngay.
 * Phần tử không có bounding box (ẩn, chưa render) → bỏ qua, để thao tác sau tự báo lỗi.
 */
export async function moveMouseSmoothly(page: Page, locator: Locator, steps = 16): Promise<void> {
  if (!isCursorEnabled() || page.isClosed()) {
    return
  }
  const target = locator.first()
  try {
    await target.scrollIntoViewIfNeeded()
  } catch {
    // Không cuộn được (đang detach...) — vẫn thử lấy box.
  }
  const box = await target.boundingBox().catch(() => null)
  if (!box) {
    return
  }
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  if (!lastPositions.has(page)) {
    // Lần đầu: đồng bộ vị trí nội bộ của Playwright (0,0) với chỗ con trỏ đang vẽ.
    await page.mouse.move(IDLE_POSITION.x, IDLE_POSITION.y)
  }
  await page.mouse.move(x, y, { steps: Math.max(1, Math.round(steps)) })
  lastPositions.set(page, { x, y })
}
