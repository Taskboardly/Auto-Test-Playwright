// Port từ bộ cũ utils/run-id.ts — thêm mode `datetime` (mặc định) và regex/format mã ticket cấu hình được
import type { RunIdMode } from '../config/types'

/**
 * Run ID = tên "lần chạy" mà kết quả được lưu dưới đó:
 *
 *   evidence/<project>/<runId>/                 summary.md + results.csv + ảnh evidence
 *   playwright-report-history/<project>/<runId> bản copy của HTML report
 *   test-results-history/<project>/<runId>      bản copy của video/trace/screenshot
 *
 * Thứ tự ưu tiên:
 *   1. `E2E_RUN_ID` — người chạy tự đặt tên, luôn thắng.
 *   2. Theo `run_id.mode` trong config.yaml của dự án:
 *      - `datetime` (mặc định): ngày giờ lúc chạy `YYYY-MM-DD_HH-mm-ss`, không bao giờ trùng.
 *      - `ticket` (hành vi bộ cũ): mã ticket đọc được từ chính lệnh chạy (đường dẫn spec,
 *        `--grep`, `E2E_TEST_FILE`, `E2E_TEST_GREP`) theo regex `run_id.ticket_pattern`,
 *        ráp theo `run_id.ticket_format`; vd `abc-dev-19-inquiry.spec.ts` -> `ABC_DEV-19`.
 *        Không tìm thấy -> `local` (folder này bị xoá và ghi mới mỗi lần chạy).
 */

export const DEFAULT_RUN_ID = 'local'

/** Regex mặc định (bộ cũ): `abc-dev-19`, `ABC_DEV-19`, `abc_dev_19` -> nhóm 1 = "abc", nhóm 2 = "19". */
export const DEFAULT_TICKET_PATTERN = '\\b([A-Za-z][A-Za-z0-9]{1,9})[-_]?DEV[-_]?(\\d+)(?!\\d)'

/** Format mặc định: `{1}`, `{2}`... = nhóm regex; nhóm 1 luôn được viết HOA. */
export const DEFAULT_TICKET_FORMAT = '{1}_DEV-{2}'

export type RunIdOptions = {
  mode: RunIdMode
  ticketPattern: string
  ticketFormat: string
  /** Mốc thời gian cho mode datetime (mặc định = lúc gọi; truyền vào để test). */
  now?: Date
}

export const DEFAULT_RUN_ID_OPTIONS: Readonly<Omit<RunIdOptions, 'now'>> = {
  mode: 'datetime',
  ticketPattern: DEFAULT_TICKET_PATTERN,
  ticketFormat: DEFAULT_TICKET_FORMAT
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** `YYYY-MM-DD_HH-mm-ss` theo giờ máy — không dùng `:` để đặt tên thư mục được trên Windows. */
export function formatRunDateTime(date: Date = new Date()): string {
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `_${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}`
  )
}

/** Regex trong config.yaml là chuỗi; sai cú pháp thì báo rõ thay vì lỗi khó hiểu của JS. */
export function compileTicketPattern(pattern: string): RegExp {
  try {
    return new RegExp(pattern, 'i')
  } catch (error) {
    throw new Error(
      `run_id.ticket_pattern không phải regex hợp lệ: ${JSON.stringify(pattern)} — ${String(error)}`
    )
  }
}

/** Ráp các nhóm regex vào format (`{1}_DEV-{2}`); nhóm 1 viết HOA như bộ cũ (`ABC_DEV-19`). */
export function formatTicket(match: RegExpMatchArray, format: string = DEFAULT_TICKET_FORMAT): string {
  return format.replace(/\{(\d+)\}/g, (_whole, index: string) => {
    const group = match[Number(index)] ?? ''
    return Number(index) === 1 ? group.toUpperCase() : group
  })
}

/**
 * Ticket đầu tiên tìm thấy trong danh sách chuỗi, chuẩn hoá theo `format`.
 * Trả về '' khi không có — KHÔNG đoán bừa, vì run-id sai làm evidence của
 * ticket này đè lên ticket khác. Giữ chữ ký cũ (gọi không kèm pattern/format
 * = hành vi bộ cũ) để code cũ vẫn dùng được.
 */
export function ticketFrom(
  values: readonly (string | undefined)[],
  pattern: string = DEFAULT_TICKET_PATTERN,
  format: string = DEFAULT_TICKET_FORMAT
): string {
  const regex = compileTicketPattern(pattern)
  for (const value of values) {
    const match = value?.match(regex)
    if (match) {
      return formatTicket(match, format)
    }
  }
  return ''
}

/**
 * Run-id của lần chạy này. `argv` = tham số lệnh (để dò mã ticket khi mode = ticket).
 * `opts` thiếu trường nào thì lấy mặc định (`datetime`, regex/format của bộ cũ).
 */
export function resolveRunId(argv: readonly string[] = [], opts: Partial<RunIdOptions> = {}): string {
  const explicit = process.env.E2E_RUN_ID?.trim()
  if (explicit) {
    return explicit
  }

  const mode = opts.mode ?? DEFAULT_RUN_ID_OPTIONS.mode
  if (mode === 'ticket') {
    return (
      ticketFrom(
        [...argv, process.env.E2E_TEST_FILE, process.env.E2E_TEST_GREP],
        opts.ticketPattern ?? DEFAULT_RUN_ID_OPTIONS.ticketPattern,
        opts.ticketFormat ?? DEFAULT_RUN_ID_OPTIONS.ticketFormat
      ) || DEFAULT_RUN_ID
    )
  }
  return formatRunDateTime(opts.now)
}
