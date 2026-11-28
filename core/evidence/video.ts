// Port từ bộ cũ utils/video.ts — hành vi giữ nguyên
import type { Locator } from '@playwright/test'

export function isVideoCaptureEnabled(): boolean {
  const videoMode = process.env.E2E_VIDEO
  return Boolean(videoMode && videoMode !== 'off')
}

export async function scrollLocatorIntoVideoView(locator: Locator): Promise<void> {
  // Timeout ngắn: phần tử vừa thao tác có thể đã biến mất (chuyển trang) → ném lỗi sớm để evidence chụp lại không khoanh.
  await locator.scrollIntoViewIfNeeded({ timeout: 1_500 })

  if (!isVideoCaptureEnabled()) {
    return
  }

  await locator.evaluate((element) => {
    element.scrollIntoView({
      block: 'center',
      inline: 'nearest'
    })
  }, undefined, { timeout: 1_500 })
}
