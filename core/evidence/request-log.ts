/**
 * Ghi log request/response của page vào `log/requests.jsonl` (mỗi dòng 1 JSON):
 *   { ts, method, url, status, ms, type }   — không ghi body.
 * Bật/tắt bằng `evidence.request_log` trong config.yaml (mặc định bật).
 * Dòng được gom trong bộ nhớ, ghi xuống file khi đầy hoặc ở teardown (`flushRequestLog`).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Page, Request, TestInfo } from '@playwright/test'
import { caseDirs, evidenceSettings } from './paths'

export const REQUEST_LOG_FILE = 'requests.jsonl'

export type RequestLogEntry = {
  /** Thời điểm gửi request (ISO). */
  ts: string
  method: string
  url: string
  /** 0 khi request thất bại (không có response). */
  status: number
  /** Thời gian từ lúc gửi tới lúc nhận response/thất bại. */
  ms: number
  /** resourceType của Playwright: document, xhr, fetch, script... */
  type: string
  /** Chỉ có khi request thất bại (net::ERR_...). */
  error?: string
}

type LogBuffer = { lines: string[]; file: string }

const FLUSH_EVERY = 200

/** Bộ đệm theo test (testId#retry). */
const buffers = new Map<string, LogBuffer>()

function keyOf(testInfo: TestInfo): string {
  return `${testInfo.testId}#${testInfo.retry}`
}

export function isRequestLogEnabled(): boolean {
  const settings = evidenceSettings()
  return settings ? settings.request_log !== false : true
}

function writeLines(buffer: LogBuffer): void {
  if (!buffer.lines.length) {
    return
  }
  const chunk = buffer.lines.join('\n') + '\n'
  buffer.lines = []
  try {
    fs.mkdirSync(path.dirname(buffer.file), { recursive: true })
    fs.appendFileSync(buffer.file, chunk, 'utf8')
  } catch {
    // Log là phụ — không làm hỏng kết quả test.
  }
}

/**
 * Gắn listener request/response/requestfailed vào page. Gọi ở fixture trước khi test chạy.
 * Tắt trong config → không làm gì.
 */
export function installRequestLog(page: Page, testInfo: TestInfo): void {
  if (!isRequestLogEnabled()) {
    return
  }
  const key = keyOf(testInfo)
  let buffer = buffers.get(key)
  if (!buffer) {
    // Chưa mkdir: writeLines tự tạo thư mục khi có dòng cần ghi (case SKIP không request nào → không có thư mục rỗng).
    buffer = { lines: [], file: path.join(caseDirs(testInfo, { mkdir: false }).log, REQUEST_LOG_FILE) }
    buffers.set(key, buffer)
  }
  const current = buffer
  const startedAt = new WeakMap<Request, { at: number; ts: string }>()

  const push = (entry: RequestLogEntry) => {
    current.lines.push(JSON.stringify(entry))
    if (current.lines.length >= FLUSH_EVERY) {
      writeLines(current)
    }
  }
  const timing = (request: Request) => {
    const started = startedAt.get(request)
    const now = Date.now()
    return {
      ts: started?.ts ?? new Date(now).toISOString(),
      ms: started ? now - started.at : 0
    }
  }

  page.on('request', (request) => {
    startedAt.set(request, { at: Date.now(), ts: new Date().toISOString() })
  })
  page.on('response', (response) => {
    const request = response.request()
    const { ts, ms } = timing(request)
    push({ ts, method: request.method(), url: request.url(), status: response.status(), ms, type: request.resourceType() })
  })
  page.on('requestfailed', (request) => {
    const { ts, ms } = timing(request)
    push({
      ts,
      method: request.method(),
      url: request.url(),
      status: 0,
      ms,
      type: request.resourceType(),
      error: request.failure()?.errorText || 'failed'
    })
  })
}

/** Ghi nốt phần còn trong bộ đệm xuống file. Gọi ở teardown của fixture. Trả về đường dẫn file (hoặc '' nếu không bật). */
export function flushRequestLog(testInfo: TestInfo): string {
  const key = keyOf(testInfo)
  const buffer = buffers.get(key)
  if (!buffer) {
    return ''
  }
  writeLines(buffer)
  buffers.delete(key)
  return buffer.file
}
