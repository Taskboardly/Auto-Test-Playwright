/**
 * Preset viewport dùng trong config.yaml (`viewport_default`, `responsive.viewports`)
 * và cột "Viewports" của test case. Tester chỉ cần ghi TÊN preset (vd `mobile-375x812`)
 * hoặc "RộngxCao" bất kỳ (vd `1600x900`); dự án có thể khai thêm `responsive.custom`.
 */
import type { ViewportKey, ViewportSize } from './types'

export const VIEWPORT_PRESETS: Readonly<Record<string, ViewportSize>> = {
  'desktop-1920x1080': { width: 1920, height: 1080 },
  'desktop-1440x900': { width: 1440, height: 900 },
  'desktop-1366x768': { width: 1366, height: 768 },
  'desktop-1280x720': { width: 1280, height: 720 },
  'tablet-1024x1366': { width: 1024, height: 1366 },
  'tablet-768x1024': { width: 768, height: 1024 },
  'mobile-375x812': { width: 375, height: 812 },
  'mobile-375x768': { width: 375, height: 768 },
  'mobile-390x844': { width: 390, height: 844 }
}

/** Viewport mặc định khi config.yaml không khai `viewport_default` (= bộ cũ 1440×900). */
export const DEFAULT_VIEWPORT_KEY: ViewportKey = 'desktop-1440x900'

export const PRESET_KEYS: readonly string[] = Object.keys(VIEWPORT_PRESETS)

/** `"1600x900"`, `"1600X900"`, `"1600×900"` → {1600, 900}; không phải dạng RộngxCao → null. */
export function parseViewportSize(key: string): ViewportSize | null {
  const match = /^\s*(\d{2,5})\s*[xX×]\s*(\d{2,5})\s*$/.exec(key)
  if (!match) return null
  return { width: Number(match[1]), height: Number(match[2]) }
}

/** Key hợp lệ (custom / preset / "WxH") hay không — dùng để validate không cần try/catch. */
export function isViewportKey(key: ViewportKey, custom: Record<string, ViewportSize> = {}): boolean {
  const k = String(key ?? '').trim()
  return Boolean(custom[k] || VIEWPORT_PRESETS[k] || parseViewportSize(k))
}

/**
 * Kích thước của 1 key viewport. Ưu tiên: custom của dự án > preset > "RộngxCao".
 * Không hiểu key → lỗi tiếng Việt liệt kê preset để tester sửa.
 */
export function resolveViewport(key: ViewportKey, custom: Record<string, ViewportSize> = {}): ViewportSize {
  const k = String(key ?? '').trim()
  const own = custom[k]
  if (own) return { width: own.width, height: own.height }
  const preset = VIEWPORT_PRESETS[k]
  if (preset) return { ...preset }
  const parsed = parseViewportSize(k)
  if (parsed) return parsed

  const customKeys = Object.keys(custom)
  throw new Error(
    `Không hiểu viewport "${k}". Dùng tên preset (${PRESET_KEYS.join(', ')}), ` +
      `dạng "RộngxCao" (vd 1600x900) hoặc khai thêm trong config.yaml → responsive.custom` +
      (customKeys.length ? ` (đang có: ${customKeys.join(', ')})` : '') +
      '.'
  )
}
