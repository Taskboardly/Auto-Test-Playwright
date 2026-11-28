/**
 * Biến cột "Đối tượng" của test case thành Locator của Playwright.
 *
 * Cột "Đối tượng" chấp nhận 3 kiểu:
 *   1. Tham chiếu từ điển  `màn.phần_tử`  hoặc  `màn.phần_tử(arg1, arg2)`
 *      → tra trong elements/*.yaml; `{0}`, `{1}` trong định nghĩa được thay bằng arg.
 *   2. Inline  `css=…`, `xpath=…`, `text=…`, `role=button[name=…]`, `label=…`,
 *      `placeholder=…`, `testid=…`.
 *   3. Chuỗi thường → tìm theo chữ hiển thị (getByText, không cần khớp tuyệt đối).
 *      Riêng chuỗi bắt đầu bằng `/` hoặc `http` là URL (dùng cho goto).
 */
import type { Locator, Page } from '@playwright/test'
import type { ElementDef, ElementDictionary } from '../config/types'

type AriaRole = Parameters<Page['getByRole']>[0]

/** Không tìm thấy màn/phần tử trong từ điển. */
export class ElementNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ElementNotFoundError'
  }
}

export type DictRef = { screen: string; name: string; args: string[] }

const DICT_REF = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)(?:\((.*)\))?$/
const INLINE_PREFIX = /^(css|xpath|text|role|label|placeholder|testid)=([\s\S]*)$/i

/** "login.submit(ABC, 2)" → { screen:'login', name:'submit', args:['ABC','2'] }; không đúng dạng → null. */
export function parseDictRef(target: string): DictRef | null {
  const match = DICT_REF.exec(target.trim())
  if (!match) {
    return null
  }
  return { screen: match[1], name: match[2], args: match[3] === undefined ? [] : splitArgs(match[3]) }
}

/** Đối tượng có dạng `màn.phần_tử` (tham chiếu từ điển). */
export function isDictRef(target: string): boolean {
  return parseDictRef(target) !== null
}

/** Đối tượng có prefix inline (css=, xpath=, …). */
export function isInlineTarget(target: string): boolean {
  return INLINE_PREFIX.test(target.trim())
}

/** Đối tượng là URL (cho goto/expect_url): bắt đầu bằng "/" hoặc "http". */
export function isUrlTarget(target: string): boolean {
  const value = target.trim()
  return value.startsWith('/') || /^https?:\/\//i.test(value)
}

/**
 * Trả về Locator cho đối tượng. `vars` dùng để thay ${ten_bien} còn sót trong
 * định nghĩa từ điển (vd css: "tr:has-text('${ten_dong}')").
 */
export function resolveTarget(
  page: Page,
  target: string,
  dict: ElementDictionary,
  vars: Record<string, string> = {}
): Locator {
  const value = target.trim()
  if (!value) {
    throw new ElementNotFoundError('Cột "Đối tượng" đang trống — keyword này cần chỉ rõ phần tử.')
  }

  const inline = INLINE_PREFIX.exec(value)
  if (inline) {
    return inlineLocator(page, inline[1].toLowerCase(), inline[2])
  }

  const ref = parseDictRef(value)
  if (ref) {
    return dictLocator(page, ref, dict, vars)
  }

  // Không có prefix, không phải từ điển → tìm theo chữ hiển thị.
  return page.getByText(value, { exact: false })
}

/** Liệt kê "màn.phần_tử" có trong từ điển (để báo lỗi/gợi ý). */
export function listDictEntries(dict: ElementDictionary, screen?: string): string[] {
  const screens = screen ? [screen] : Object.keys(dict)
  const entries: string[] = []
  for (const key of screens) {
    for (const name of Object.keys(dict[key] ?? {})) {
      entries.push(`${key}.${name}`)
    }
  }
  return entries
}

/** Kiểm tra tham chiếu có trong từ điển không; trả về thông báo lỗi tiếng Việt hoặc null. */
export function dictRefError(ref: DictRef, dict: ElementDictionary): string | null {
  const screen = dict[ref.screen]
  if (!screen) {
    const screens = Object.keys(dict)
    return (
      `Không tìm thấy phần tử '${ref.screen}.${ref.name}' trong elements/*.yaml ` +
      (screens.length ? `(màn '${ref.screen}' chưa khai; có màn: ${screens.join(', ')})` : '(chưa có màn nào được khai)')
    )
  }
  if (!(ref.name in screen)) {
    const entries = listDictEntries(dict, ref.screen)
    return `Không tìm thấy phần tử '${ref.screen}.${ref.name}' trong elements/*.yaml (có: ${entries.join(', ') || 'trống'})`
  }
  return null
}

// ---------------------------------------------------------------- nội bộ

function dictLocator(page: Page, ref: DictRef, dict: ElementDictionary, vars: Record<string, string>): Locator {
  const error = dictRefError(ref, dict)
  if (error) {
    throw new ElementNotFoundError(error)
  }
  return locatorFromDef(page, ref.screen, ref.name, dict, ref.args, vars, 0)
}

function locatorFromDef(
  page: Page,
  screen: string,
  name: string,
  dict: ElementDictionary,
  args: string[],
  vars: Record<string, string>,
  depth: number
): Locator {
  if (depth > 5) {
    throw new ElementNotFoundError(`Phần tử '${screen}.${name}' có 'within' lồng nhau quá sâu (vòng lặp?).`)
  }
  const raw = dict[screen]?.[name]
  if (raw === undefined) {
    throw new ElementNotFoundError(dictRefError({ screen, name, args }, dict) ?? `Không tìm thấy '${screen}.${name}'`)
  }
  const def = substituteDef(raw, args, vars)

  // Chuỗi thuần = css, nhưng vẫn cho phép viết "text=…" / "role=…" trong yaml.
  if (typeof def === 'string') {
    const inline = INLINE_PREFIX.exec(def.trim())
    return inline ? inlineLocator(page, inline[1].toLowerCase(), inline[2]) : page.locator(def)
  }

  const scope: Page | Locator = def.within
    ? locatorFromDef(page, screen, def.within, dict, args, vars, depth + 1)
    : page

  let locator: Locator
  if (def.css) {
    locator = scope.locator(def.css)
  } else if (def.xpath) {
    locator = scope.locator(def.xpath.startsWith('xpath=') ? def.xpath : `xpath=${def.xpath}`)
  } else if (def.testid) {
    locator = scope.getByTestId(def.testid)
  } else if (def.role) {
    locator = scope.getByRole(def.role as AriaRole, def.name ? { name: def.name } : {})
  } else if (def.label) {
    locator = scope.getByLabel(def.label)
  } else if (def.placeholder) {
    locator = scope.getByPlaceholder(def.placeholder)
  } else if (def.text) {
    locator = scope.getByText(def.text, { exact: false })
  } else {
    throw new ElementNotFoundError(
      `Phần tử '${screen}.${name}' trong elements/*.yaml chưa có cách tìm: cần 1 trong css / xpath / text / role / label / placeholder / testid.`
    )
  }

  // css/xpath/role… kết hợp thêm text → lọc theo chữ hiển thị.
  if (def.text && !(def.css === undefined && def.xpath === undefined && def.testid === undefined && def.role === undefined && def.label === undefined && def.placeholder === undefined)) {
    locator = locator.filter({ hasText: def.text })
  }
  if (typeof def.nth === 'number') {
    locator = locator.nth(def.nth)
  }
  return locator
}

/** Thay {0},{1} bằng args và ${var} bằng vars trong mọi chuỗi của định nghĩa. */
function substituteDef(def: ElementDef, args: string[], vars: Record<string, string>): ElementDef {
  const apply = (text: string): string =>
    text
      .replace(/\{(\d+)\}/g, (match, index: string) => (args[Number(index)] !== undefined ? args[Number(index)] : match))
      .replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, key: string) => (vars[key] !== undefined ? vars[key] : match))

  if (typeof def === 'string') {
    return apply(def)
  }
  const out: Exclude<ElementDef, string> = { ...def }
  for (const key of ['css', 'xpath', 'text', 'role', 'name', 'label', 'placeholder', 'testid'] as const) {
    const value = out[key]
    if (typeof value === 'string') {
      out[key] = apply(value)
    }
  }
  return out
}

function inlineLocator(page: Page, kind: string, rawValue: string): Locator {
  const value = rawValue.trim()
  switch (kind) {
    case 'css':
      return page.locator(value)
    case 'xpath':
      return page.locator(`xpath=${value}`)
    case 'testid':
      return page.getByTestId(unquote(value))
    case 'label':
      return page.getByLabel(unquote(value))
    case 'placeholder':
      return page.getByPlaceholder(unquote(value))
    case 'text': {
      // text="Đăng nhập" (có ngoặc kép) = khớp tuyệt đối; không ngoặc = chứa.
      const exact = isQuoted(value)
      return page.getByText(unquote(value), { exact })
    }
    case 'role': {
      const match = /^([A-Za-z]+)\s*(?:\[([\s\S]*)\])?$/.exec(value)
      if (!match) {
        throw new ElementNotFoundError(`Đối tượng "role=${value}" sai dạng. Mẫu đúng: role=button[name=Đăng nhập]`)
      }
      const options: { name?: string | RegExp; exact?: boolean } = {}
      for (const pair of splitArgs(match[2] ?? '')) {
        const eq = pair.indexOf('=')
        const key = (eq >= 0 ? pair.slice(0, eq) : pair).trim().toLowerCase()
        const val = eq >= 0 ? pair.slice(eq + 1).trim() : ''
        if (key === 'name') {
          const regex = /^\/(.*)\/([a-z]*)$/.exec(val)
          options.name = regex ? new RegExp(regex[1], regex[2]) : unquote(val)
          if (!regex && isQuoted(val)) {
            options.exact = true
          }
        } else if (key === 'exact') {
          options.exact = val === '' || val.toLowerCase() === 'true'
        }
      }
      return page.getByRole(match[1].toLowerCase() as AriaRole, options)
    }
    default:
      throw new ElementNotFoundError(`Prefix "${kind}=" không hỗ trợ. Dùng css= / xpath= / text= / role= / label= / placeholder= / testid=`)
  }
}

/** Tách "a, 'b, c', d" → ['a', 'b, c', 'd'] (tôn trọng dấu nháy). */
function splitArgs(text: string): string[] {
  const out: string[] = []
  let current = ''
  let quote: string | null = null
  for (const ch of text) {
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ',') {
      out.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim() !== '' || out.length) {
    out.push(current.trim())
  }
  return out
}

function isQuoted(value: string): boolean {
  return value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
}

function unquote(value: string): string {
  return isQuoted(value) ? value.slice(1, -1) : value
}
