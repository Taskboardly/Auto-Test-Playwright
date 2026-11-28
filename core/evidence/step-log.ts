/**
 * Ghi kết quả từng step vào `log/steps.log` — 1 dòng / step, dễ đọc bằng mắt:
 *
 *   2026-09-20T10:15:01.234Z | Bước 03 | click login.submit | PASS | 412ms | Bấm Đăng nhập
 *   2026-09-20T10:15:05.001Z | Bước 04 | expect_visible dashboard.title | FAIL | 15003ms | Tiêu đề hiện — Timeout 15000ms ...
 *
 * Cột cuối = mô tả bước (export docx dùng làm caption ảnh); bước FAIL nối thêm " — <lỗi 1 dòng>".
 *
 * executor gọi `logStep(testInfo, result)` sau mỗi step (kể cả FAIL/SKIP).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { TestInfo } from '@playwright/test'
import type { StepResult } from '../config/types'
import { caseDirs } from './paths'

export const STEP_LOG_FILE = 'steps.log'

/** Gom message nhiều dòng thành 1 dòng để log không vỡ cột. */
function oneLine(value: string | undefined): string {
  return (value || '')
    .replace(/\u001b\[[0-9;]*m/g, '') // bỏ mã màu ANSI của Playwright
    .replace(/\s*\r?\n\s*/g, ' ⏎ ')
    .trim()
}

/** Dòng log của 1 step (không có xuống dòng cuối). */
export function formatStepLine(result: StepResult, at: Date = new Date()): string {
  const no = String(result.no).padStart(2, '0')
  const what = `${result.keyword} ${result.target}`.trim()
  const status = result.status.toUpperCase()
  const note = [oneLine(result.description), oneLine(result.message)].filter(Boolean).join(' — ')
  return `${at.toISOString()} | Bước ${no} | ${what} | ${status} | ${Math.round(result.durationMs)}ms | ${note}`
}

/** Ghi 1 step vào log/steps.log của case. Không bao giờ ném lỗi (log là phụ). */
export function logStep(testInfo: TestInfo, result: StepResult): string {
  const file = path.join(caseDirs(testInfo).log, STEP_LOG_FILE)
  try {
    fs.appendFileSync(file, formatStepLine(result) + '\n', 'utf8')
  } catch {
    // bỏ qua
  }
  return file
}
