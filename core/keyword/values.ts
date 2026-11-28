/**
 * Giá trị trong cột "Giá trị"/"Đối tượng" của test case có thể chứa biến:
 *
 *   ${env.E2E_ADMIN_USER}   biến trong file env của project (hoặc biến shell)
 *   ${data.users.admin}     dữ liệu trong data/*.yaml (đường dẫn bằng dấu chấm)
 *   ${ten_bien}             biến do keyword `store` lưu trước đó
 *   ${random:6}             chuỗi số ngẫu nhiên 6 ký tự (mặc định 6)
 *   ${today:YYYY/MM/DD}     ngày hôm nay theo định dạng (mặc định YYYY-MM-DD)
 *   ${now}                  ngày giờ hiện tại YYYY-MM-DD HH:mm:ss (có thể ${now:HHmmss})
 *
 * File này còn chứa vài hàm xử lý chuỗi dùng chung cho module keyword
 * (bỏ dấu, slug tên file, chuẩn hoá header cột).
 */

// ---------------------------------------------------------------- chuỗi

/** "Đăng nhập" → "Dang nhap" (bỏ dấu tiếng Việt, giữ hoa/thường). */
export function stripDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
}

/**
 * Chuẩn hoá header cột / tên keyword để so khớp không phân biệt hoa/thường/dấu:
 * "Bỏ qua (lý do)" → "bo qua ly do", "case_id" → "case id".
 */
export function normalizeKey(text: string): string {
  return stripDiacritics(String(text ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Slug không dấu để đặt tên file ảnh: "login.submit" → "login-submit". */
export function slugify(text: string, maxLength = 60): string {
  const slug = stripDiacritics(String(text ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.slice(0, maxLength).replace(/-+$/g, '')
}

// ---------------------------------------------------------------- nội suy

export type ValueContext = {
  /** Mặc định process.env. */
  env?: NodeJS.ProcessEnv
  /** Dữ liệu gộp từ data/*.yaml. */
  data?: Record<string, unknown>
  /** Biến do keyword `store` lưu. */
  vars?: Record<string, string>
  /** Đường dẫn file env đang dùng — chỉ để ghi vào thông báo lỗi. */
  envFile?: string | null
  /** Thời điểm dùng cho ${today}/${now} (test có thể cố định). */
  now?: Date
}

/** Thiếu biến env / data / var khi nội suy. */
export class MissingValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MissingValueError'
  }
}

const PLACEHOLDER = /\$\{([^}]+)\}/g

/** Thay mọi ${...} trong chuỗi. Chuỗi không có ${ trả về nguyên. */
export function interpolate(value: string, ctx: ValueContext = {}): string {
  if (!value || !value.includes('${')) {
    return value ?? ''
  }
  return value.replace(PLACEHOLDER, (_match, rawExpr: string) => resolvePlaceholder(rawExpr.trim(), ctx))
}

function resolvePlaceholder(expr: string, ctx: ValueContext): string {
  if (expr.startsWith('env.')) {
    return resolveEnv(expr.slice(4), ctx)
  }
  if (expr.startsWith('data.')) {
    return resolveData(expr.slice(5), ctx)
  }
  if (expr === 'random' || expr.startsWith('random:')) {
    const length = Number(expr.split(':')[1] || 6)
    return randomDigits(Number.isFinite(length) && length > 0 ? Math.floor(length) : 6)
  }
  if (expr === 'today' || expr.startsWith('today:')) {
    return formatDate(ctx.now ?? new Date(), expr.split(':').slice(1).join(':') || 'YYYY-MM-DD')
  }
  if (expr === 'now' || expr.startsWith('now:')) {
    return formatDate(ctx.now ?? new Date(), expr.split(':').slice(1).join(':') || 'YYYY-MM-DD HH:mm:ss')
  }
  if (expr === 'timestamp') {
    return String((ctx.now ?? new Date()).getTime())
  }
  return resolveVar(expr, ctx)
}

function resolveEnv(name: string, ctx: ValueContext): string {
  const env = ctx.env ?? process.env
  const value = env[name]
  if (value === undefined || value === '') {
    const envFile = ctx.envFile || process.env.E2E_ENV_FILE || 'projects/<dự án>/env/<môi trường>.env'
    throw new MissingValueError(
      `Thiếu biến môi trường ${name} (test case dùng \${env.${name}}). ` +
        `Thêm dòng "${name}=..." vào file env ${envFile} rồi chạy lại.`
    )
  }
  return value
}

function resolveData(pathExpr: string, ctx: ValueContext): string {
  const data = ctx.data ?? {}
  const found = lookupPath(data, pathExpr)
  if (found === undefined) {
    const available = Object.keys(data)
    throw new MissingValueError(
      `Không có dữ liệu '${pathExpr}' trong data/*.yaml (test case dùng \${data.${pathExpr}}). ` +
        (available.length ? `Khoá cấp 1 đang có: ${available.join(', ')}.` : 'Thư mục data/ chưa có file yaml nào.')
    )
  }
  return stringifyValue(found)
}

function resolveVar(name: string, ctx: ValueContext): string {
  const vars = ctx.vars ?? {}
  if (!(name in vars)) {
    const known = Object.keys(vars)
    throw new MissingValueError(
      `Biến '${name}' chưa có giá trị (test case dùng \${${name}}). ` +
        `Dùng keyword "store" để lưu biến trước, hoặc viết \${env.${name}} / \${data.${name}} nếu ý là biến env/dữ liệu.` +
        (known.length ? ` Biến đang có: ${known.join(', ')}.` : '')
    )
  }
  return vars[name]
}

/** Tra đường dẫn "a.b.0.c" hoặc "a.b[0].c" trong object; không có → undefined. */
export function lookupPath(root: unknown, pathExpr: string): unknown {
  const parts = pathExpr
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter((part) => part !== '')
  let current: unknown = root
  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined
    }
    if (Array.isArray(current)) {
      current = current[Number(part)]
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[part]
    } else {
      return undefined
    }
  }
  return current
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (value instanceof Date) {
    return formatDate(value, 'YYYY-MM-DD')
  }
  return JSON.stringify(value)
}

function randomDigits(length: number): string {
  let out = ''
  while (out.length < length) {
    out += Math.floor(Math.random() * 10)
  }
  return out
}

/** Định dạng ngày giờ với các token YYYY YY MM M DD D HH H mm m ss s. */
export function formatDate(date: Date, format: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const tokens: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    YY: String(date.getFullYear()).slice(-2),
    MM: pad(date.getMonth() + 1),
    M: String(date.getMonth() + 1),
    DD: pad(date.getDate()),
    D: String(date.getDate()),
    HH: pad(date.getHours()),
    H: String(date.getHours()),
    mm: pad(date.getMinutes()),
    m: String(date.getMinutes()),
    ss: pad(date.getSeconds()),
    s: String(date.getSeconds())
  }
  return format.replace(/YYYY|YY|MM|DD|HH|mm|ss|M|D|H|m|s/g, (token) => tokens[token] ?? token)
}
