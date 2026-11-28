/**
 * Chạy các bước (Step) của 1 test case bằng keyword (DESIGN §3.4).
 *
 * Mỗi bước = 1 `test.step("Bước N: keyword đối_tượng")`:
 *   1. nội suy ${...} ở cột Đối tượng / Giá trị
 *   2. đổi thanh mô tả video sang "Bước NN — Mô tả" (khi quay video)
 *   3. thao tác chuột → di con trỏ mượt tới phần tử (khi quay video)
 *   4. chạy keyword
 *   5. chụp ảnh evidence (theo cột "Chụp ảnh" hoặc evidence.capture của project) — badge ghi số bước trong sheet
 *   6. ghi 1 dòng vào log/steps.log
 * Bước lỗi → chụp ảnh "loi" (khung đỏ, KHÔNG ĐẠT), ghi log/error.txt, rồi ném lỗi → case FAIL.
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page, TestInfo } from '@playwright/test'
import type {
  CaptureMode,
  CellMetadata,
  ElementDictionary,
  ProjectConfig,
  ResolvedProject,
  Step,
  StepResult
} from '../config/types'
import { attachFileEvidence, attachTextEvidence, captureEvidence } from '../evidence/evidence'
import { evidenceLabels } from '../evidence/evidence-labels'
import { moveMouseSmoothly } from '../evidence/cursor'
import { caseDirs } from '../evidence/paths'
import { logStep } from '../evidence/step-log'
import { installVideoCaption, setVideoCaption } from '../evidence/video-caption'
import { isVideoCaptureEnabled } from '../evidence/video'
import { isDictRef, resolveTarget } from './elements'
import { KEYWORDS, normalizeKeyword, suggestKeywords } from './keywords'
import type { KeywordName, KeywordSpec } from './keywords'
import { loadElements } from './loaders'
import { interpolate, slugify } from './values'

// ---------------------------------------------------------------- ngữ cảnh chạy

export type StepContext = {
  /** Trang đang thao tác — đổi khi new_tab/switch_tab/close_tab. */
  page: Page
  context: BrowserContext
  testInfo: TestInfo
  config: ProjectConfig
  /** Đường dẫn projects/<tên> (để tìm file upload trong data/). */
  root: string
  envFile: string | null
  dict: ElementDictionary
  data: Record<string, unknown>
  /** Biến do keyword store lưu; dùng lại bằng ${tên}. */
  vars: Record<string, string>
  caseId: string
  /** File tải về gần nhất (keyword download); attached = đã copy vào evidence rồi. */
  lastDownload?: { path: string; suggestedName: string; attached?: boolean }
}

/** Dạng rút gọn để tạo StepContext (auth.setup / spec TS chỉ cần đưa page + testInfo + resolved). */
export type StepContextInit = {
  page: Page
  testInfo: TestInfo
  resolved: ResolvedProject
  /** Mặc định page.context(). */
  context?: BrowserContext
  /** Từ điển phần tử (`dict` hoặc `elements` đều được; thiếu thì nạp từ elements/*.yaml). */
  dict?: ElementDictionary
  elements?: ElementDictionary
  data?: Record<string, unknown>
  caseId?: string
  /** Object này được DÙNG CHUNG (không copy) để biến `store` sống qua nhiều lần gọi runSteps. */
  vars?: Record<string, string>
}

/** Tạo ngữ cảnh chạy step cho 1 case. Biến sẵn có: ${caseId}, ${role}, ${viewport}, ${zoom}, ${baseUrl}. */
export function createStepContext(init: StepContextInit): StepContext {
  const metadata = (init.testInfo.project.metadata ?? {}) as Partial<CellMetadata>
  const caseId = init.caseId ?? init.testInfo.title.split('|')[0].trim()
  const vars = init.vars ?? {}
  const defaults: Record<string, string> = {
    caseId,
    role: metadata.role ?? '',
    viewport: metadata.viewportKey ?? init.resolved.config.viewport_default,
    zoom: String(metadata.zoom ?? 100),
    baseUrl: init.resolved.baseUrl
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in vars)) {
      vars[key] = value
    }
  }
  const dict = init.dict ?? init.elements ?? loadElements({ root: init.resolved.root, config: init.resolved.config })
  return {
    page: init.page,
    context: init.context ?? init.page.context(),
    testInfo: init.testInfo,
    config: init.resolved.config,
    root: init.resolved.root,
    envFile: init.resolved.envFile,
    dict,
    data: init.data ?? {},
    vars,
    caseId
  }
}

/** Cùng 1 object init → cùng 1 StepContext (để ctx.page đổi khi new_tab vẫn giữ qua các lần gọi). */
const contextCache = new WeakMap<object, StepContext>()

function toStepContext(ctx: StepContext | StepContextInit): StepContext {
  if ('config' in ctx && 'dict' in ctx && 'context' in ctx && ctx.context) {
    return ctx as StepContext
  }
  const cached = contextCache.get(ctx)
  if (cached) {
    return cached
  }
  const created = createStepContext(ctx as StepContextInit)
  contextCache.set(ctx, created)
  return created
}

export type RunOptions = {
  /**
   * Ghi đè evidence.capture của project: 'every_step' | 'on_fail'.
   * false = không chụp ảnh, không ghi log (vd bước đăng nhập trong auth.setup); true = 'every_step'.
   */
  capture?: CaptureMode | boolean
  /** false = không chụp ảnh, không ghi log. Mặc định true. */
  evidence?: boolean
  /** Ảnh khi bước lỗi chụp cả trang? Mặc định evidence.full_page_on_fail. */
  fullPageOnFail?: boolean
  /** Ảnh từng bước chụp cả trang? Mặc định true (giống captureEvidence bộ cũ). */
  fullPageSteps?: boolean
}

/** Chạy tuần tự các bước; bước nào lỗi thì dừng và ném lỗi. Trả về kết quả từng bước đã chạy. */
export async function runSteps(ctx: StepContext | StepContextInit, steps: Step[], opts: RunOptions = {}): Promise<StepResult[]> {
  const stepCtx = toStepContext(ctx)
  const results: StepResult[] = []
  for (const step of steps) {
    results.push(await runStep(stepCtx, step, opts))
  }
  return results
}

/** Chạy 1 bước trong test.step(); lỗi → chụp ảnh FAIL + error.txt rồi ném tiếp. */
export async function runStep(ctxLike: StepContext | StepContextInit, step: Step, opts: RunOptions = {}): Promise<StepResult> {
  const ctx = toStepContext(ctxLike)
  const keyword = normalizeKeyword(step.keyword)
  if (!keyword) {
    const suggestion = suggestKeywords(step.keyword)
    throw new Error(
      `Bước ${step.no}: keyword "${step.keyword}" không hợp lệ` +
        (step.source ? ` (${step.source.file}, ${step.source.location})` : '') +
        (suggestion.length ? `. Ý bạn là: ${suggestion.join(', ')}?` : '') +
        ' Xem bảng keyword trong README.'
    )
  }
  const spec = KEYWORDS[keyword]
  const valueCtx = { data: ctx.data, vars: ctx.vars, envFile: ctx.envFile }
  const target = interpolate(step.target, valueCtx).trim()
  // Mã JS có thể chứa ${...} của chính JavaScript → không nội suy.
  const value = keyword === 'js' ? step.value : interpolate(step.value, valueCtx)
  const description = step.description?.trim() || spec.describe(target, value)
  const title = `Bước ${step.no}: ${keyword}${target ? ` ${target}` : ''}`
  const evidenceOn = opts.evidence !== false && opts.capture !== false
  const captureMode: CaptureMode =
    opts.capture === true ? 'every_step' : typeof opts.capture === 'string' ? opts.capture : ctx.config.evidence.capture
  const shouldCapture = evidenceOn && (step.capture ?? (captureMode === 'every_step' && spec.autoCapture))
  const startedAt = Date.now()

  const run: StepRun = {
    ctx,
    no: step.no,
    keyword,
    spec,
    target,
    value,
    description,
    usedLocator: null,
    captured: false,
    loc() {
      if (!this.usedLocator) {
        this.usedLocator = resolveTarget(ctx.page, target, ctx.dict, ctx.vars)
      }
      return this.usedLocator
    },
    locOpt() {
      return target ? this.loc() : null
    }
  }

  try {
    await test.step(title, async () => {
      try {
        // Thanh mô tả video đổi NGAY khi bước bắt đầu (lúc rê chuột/gõ phím đã thấy đúng bước),
        // không chờ tới lúc chụp ảnh; bước không chụp ảnh cũng hiện trên thanh. No-op khi không quay video.
        await setVideoCaption(ctx.page, `${evidenceLabels().step} ${stepLabelOf(step)} — ${description}`)
        if (spec.mouse && target && spec.target !== 'raw') {
          await moveMouseSmoothly(ctx.page, run.loc())
        }
        await HANDLERS[keyword](run)
        if (shouldCapture && !run.captured && !ctx.page.isClosed()) {
          await captureStep(ctx, step, stepSlug(step.no, keyword, target), description, run.usedLocator, opts.fullPageSteps ?? true)
        }
      } catch (error) {
        if (evidenceOn) {
          await captureFailure(ctx, step, keyword, target, description, error, opts)
        }
        throw annotateError(error, title, value)
      }
    })
  } catch (error) {
    const result: StepResult = {
      no: step.no,
      keyword,
      target,
      status: 'fail',
      durationMs: Date.now() - startedAt,
      message: firstLine(error),
      description
    }
    if (evidenceOn) {
      logStep(ctx.testInfo, result)
    }
    throw error
  }

  const result: StepResult = { no: step.no, keyword, target, status: 'pass', durationMs: Date.now() - startedAt, description }
  if (evidenceOn) {
    logStep(ctx.testInfo, result)
  }
  return result
}

/**
 * Ảnh sau bước: khoanh phần tử nếu nó CÒN hiện. Bấm nút làm chuyển trang thì nút không còn →
 * chờ trang mới tải xong rồi chụp không khoanh (không chờ 15s rồi báo lỗi giả).
 */
async function captureStep(ctx: StepContext, step: Step, slug: string, description: string, locator: Locator | null, fullPage: boolean): Promise<void> {
  let locators: Locator[] = []
  if (locator) {
    await ctx.page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => undefined)
    const visible = await locator.first().isVisible().catch(() => false)
    locators = visible ? [locator] : []
  }
  const stepLabel = stepLabelOf(step)
  try {
    await captureEvidence(ctx.page, ctx.testInfo, slug, { locators, description, fullPage, stepLabel })
  } catch (error) {
    if (!locators.length || ctx.page.isClosed()) {
      throw error
    }
    // Phần tử vừa biến mất giữa chừng (animation, chuyển trang) → chụp lại không khoanh.
    await captureEvidence(ctx.page, ctx.testInfo, slug, { locators: [], description, fullPage, stepLabel })
  }
}

/** Tên file ảnh của bước: "3-click-login-submit" (không dấu). */
export function stepSlug(no: number, keyword: string, target: string): string {
  const targetSlug = slugify(target)
  return targetSlug ? `${no}-${keyword}-${targetSlug}` : `${no}-${keyword}`
}

/** Số bước của tester in trên badge ảnh / thanh mô tả video / caption docx: "03" (cột Bước trong sheet). */
export function stepLabelOf(step: Pick<Step, 'no'>): string {
  return String(step.no).padStart(2, '0')
}

async function captureFailure(
  ctx: StepContext,
  step: Step,
  keyword: KeywordName,
  target: string,
  description: string,
  error: unknown,
  opts: RunOptions
): Promise<void> {
  // Không truyền locator: phần tử có thể chính là thứ không hiện → chỉ khoanh khung đỏ toàn trang.
  let captureProblem = ''
  if (!ctx.page.isClosed()) {
    try {
      await captureEvidence(ctx.page, ctx.testInfo, 'loi', {
        status: 'FAIL',
        fullPage: opts.fullPageOnFail ?? ctx.config.evidence.full_page_on_fail,
        description,
        stepLabel: stepLabelOf(step)
      })
    } catch (captureError) {
      // Chụp ảnh lỗi là phụ; lỗi gốc của bước mới quan trọng — nhưng phải nói rõ vì sao thiếu ảnh.
      captureProblem = firstLine(captureError) || String(captureError)
      console.warn(`⚠️ Không chụp được ảnh lỗi (bước ${step.no}, case ${ctx.caseId}): ${captureProblem}`)
    }
  } else {
    captureProblem = 'trang đã đóng'
  }
  try {
    const dir = caseDirs(ctx.testInfo).log
    fs.mkdirSync(dir, { recursive: true })
    let url = ''
    try {
      url = ctx.page.isClosed() ? '' : ctx.page.url()
    } catch {
      url = ''
    }
    const lines = [
      `Case: ${ctx.caseId}`,
      `Bước ${step.no}: ${keyword} ${target}`.trim(),
      step.value ? `Giá trị: ${step.value}` : '',
      `Mô tả: ${description}`,
      step.source ? `Nguồn: ${step.source.file} (${step.source.location})` : '',
      url ? `URL: ${url}` : '',
      `Thời gian: ${new Date().toISOString()}`,
      captureProblem ? `Không chụp được ảnh lỗi: ${captureProblem}` : '',
      '',
      'Lỗi:',
      error instanceof Error ? error.stack || error.message : String(error)
    ].filter((line) => line !== '')
    fs.writeFileSync(path.join(dir, 'error.txt'), lines.join('\n') + '\n', 'utf8')
  } catch {
    // Ghi file lỗi là phụ.
  }
}

/** Gắn thêm dòng "Bước N: …" vào cuối message để terminal/report dễ tra (đoạn đầu message giữ nguyên). */
function annotateError(error: unknown, title: string, value: string): unknown {
  if (error instanceof Error && !error.message.includes(title)) {
    try {
      error.message += `\n\n${title}${value ? ` = ${value}` : ''}`
    } catch {
      // message chỉ đọc — bỏ qua
    }
  }
  return error
}

function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n').find((line) => line.trim() !== '')?.trim() ?? ''
}

// ---------------------------------------------------------------- handler từng keyword

type StepRun = {
  ctx: StepContext
  no: number
  keyword: KeywordName
  spec: KeywordSpec
  target: string
  value: string
  description: string
  /** Locator đã dùng (để khoanh vùng trên ảnh). */
  usedLocator: Locator | null
  /** Handler đã tự chụp ảnh → không chụp thêm. */
  captured: boolean
  /** Locator của Đối tượng (bắt buộc). */
  loc(): Locator
  /** Locator của Đối tượng, null nếu trống. */
  locOpt(): Locator | null
}

type Handler = (run: StepRun) => Promise<void>

function need(run: StepRun, what: 'target' | 'value'): string {
  const text = what === 'target' ? run.target : run.value
  if (!text) {
    throw new Error(
      `Bước ${run.no}: keyword "${run.keyword}" cần cột ${what === 'target' ? 'Đối tượng' : 'Giá trị'}. ${run.spec.help}`
    )
  }
  return text
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function contains(text: string): RegExp {
  return new RegExp(escapeRegExp(text))
}

/** "attr=value" → [attr, value]; không có "=" → [attr, undefined]. */
function splitPair(text: string): [string, string | undefined] {
  const eq = text.indexOf('=')
  return eq < 0 ? [text.trim(), undefined] : [text.slice(0, eq).trim(), text.slice(eq + 1).trim()]
}

function parseMs(text: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|giây|giay)?$/i.exec(text.trim())
  if (!match) {
    throw new Error(`Thời gian chờ "${text}" không hợp lệ — ghi số mili giây (2000) hoặc giây (2s)`)
  }
  const amount = Number(match[1])
  return match[2] && match[2].toLowerCase() !== 'ms' ? Math.round(amount * 1000) : Math.round(amount)
}

/** Đường dẫn file trong data/ của project (hoặc tuyệt đối / tương đối project). */
function resolveDataFile(ctx: StepContext, file: string): string {
  const candidates = path.isAbsolute(file)
    ? [file]
    : [path.join(ctx.root, 'data', file), path.join(ctx.root, file), path.resolve(file)]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  throw new Error(`Không tìm thấy file "${file}". Đặt file vào thư mục ${path.join(ctx.root, 'data')} rồi ghi tên file (vd anh.png)`)
}

function pagesOf(ctx: StepContext): Page[] {
  return ctx.context.pages().filter((page) => !page.isClosed())
}

async function switchToPage(ctx: StepContext, page: Page): Promise<void> {
  ctx.page = page
  try {
    await page.bringToFront()
  } catch {
    // Trang vừa đóng — bỏ qua.
  }
}

async function adoptNewPage(ctx: StepContext, page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded').catch(() => undefined)
  try {
    await installVideoCaption(page, ctx.testInfo)
  } catch {
    // Thanh mô tả video là phụ.
  }
  await switchToPage(ctx, page)
}

async function textOf(locator: Locator): Promise<string> {
  const tag = await locator.evaluate((element) => element.tagName.toLowerCase()).catch(() => '')
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return (await locator.inputValue()).trim()
  }
  return (await locator.innerText()).trim()
}

const HANDLERS: Record<KeywordName, Handler> = {
  // ---------------------------------------------------------------- điều hướng
  async goto(run) {
    const url = need(run, 'target')
    await run.ctx.page.goto(url)
  },
  async reload(run) {
    await run.ctx.page.reload()
  },
  async back(run) {
    await run.ctx.page.goBack()
  },
  async forward(run) {
    await run.ctx.page.goForward()
  },
  async new_tab(run) {
    const { ctx } = run
    if (run.target) {
      const [newPage] = await Promise.all([ctx.context.waitForEvent('page'), run.loc().click()])
      run.usedLocator = null // phần tử nằm ở tab cũ, không khoanh trên tab mới
      await adoptNewPage(ctx, newPage)
      return
    }
    const newPage = await ctx.context.newPage()
    await adoptNewPage(ctx, newPage)
    if (run.value) {
      await newPage.goto(run.value)
    }
  },
  async switch_tab(run) {
    const { ctx } = run
    const pages = pagesOf(ctx)
    const raw = (run.value || run.target || '').trim().toLowerCase()
    let index: number
    if (!raw || raw === 'last' || raw === 'cuoi' || raw === 'cuối') {
      index = pages.length - 1
    } else if (raw === 'first' || raw === 'dau' || raw === 'đầu') {
      index = 0
    } else {
      index = Number(raw) - 1
    }
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new Error(`Không có tab số ${raw} (đang mở ${pages.length} tab). Ghi số thứ tự tab từ 1, hoặc "last".`)
    }
    await switchToPage(ctx, pages[index])
  },
  async close_tab(run) {
    const { ctx } = run
    const closing = ctx.page
    const remaining = pagesOf(ctx).filter((page) => page !== closing)
    await closing.close()
    if (remaining.length) {
      await switchToPage(ctx, remaining[remaining.length - 1])
    }
  },

  // ---------------------------------------------------------------- thao tác
  async click(run) {
    await run.loc().click()
  },
  async dblclick(run) {
    await run.loc().dblclick()
  },
  async right_click(run) {
    await run.loc().click({ button: 'right' })
  },
  async hover(run) {
    await run.loc().hover()
  },
  async fill(run) {
    await run.loc().fill(run.value)
  },
  async type(run) {
    // Gõ từng ký tự để video thấy chữ nhập dần.
    await run.loc().pressSequentially(need(run, 'value'), { delay: isVideoCaptureEnabled() ? 80 : 20 })
  },
  async clear(run) {
    await run.loc().clear()
  },
  async press(run) {
    let key = run.value
    let locator: Locator | null = null
    if (run.target) {
      if (!key && !isDictRef(run.target) && !run.target.includes('=')) {
        key = run.target // tester ghi tên phím ở cột Đối tượng
      } else {
        locator = run.loc()
      }
    }
    if (!key) {
      throw new Error(`Bước ${run.no}: press cần tên phím ở cột Giá trị (Enter, Tab, Escape, Control+A…)`)
    }
    if (locator) {
      await locator.press(key)
    } else {
      await run.ctx.page.keyboard.press(key)
    }
  },
  async select(run) {
    const value = need(run, 'value')
    const options = value.includes(';') ? value.split(';').map((item) => item.trim()).filter(Boolean) : value
    // Chuỗi khớp cả value lẫn nhãn option.
    await run.loc().selectOption(options)
  },
  async check(run) {
    await run.loc().check()
  },
  async uncheck(run) {
    await run.loc().uncheck()
  },
  async upload(run) {
    const files = need(run, 'value')
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => resolveDataFile(run.ctx, item))
    await run.loc().setInputFiles(files)
  },
  async drag(run) {
    const destination = resolveTarget(run.ctx.page, need(run, 'value'), run.ctx.dict, run.ctx.vars)
    await run.loc().dragTo(destination)
  },
  async scroll_to(run) {
    await run.loc().scrollIntoViewIfNeeded()
  },
  async scroll(run) {
    const raw = need(run, 'value').trim().toLowerCase()
    const px = raw === 'xuong' || raw === 'xuống' || raw === 'down' ? 500 : raw === 'len' || raw === 'lên' || raw === 'up' ? -500 : Number(raw)
    if (!Number.isFinite(px)) {
      throw new Error(`Giá trị cuộn "${run.value}" không hợp lệ — ghi số px (âm = cuộn lên) hoặc "xuống"/"lên"`)
    }
    await run.ctx.page.mouse.wheel(0, px)
    await run.ctx.page.waitForTimeout(150)
  },
  async dialog(run) {
    const raw = run.value.trim()
    const [action, ...rest] = raw.split(':')
    const kind = normalizeDialogAction(action)
    const text = rest.join(':').trim()
    run.ctx.page.once('dialog', (dialog) => {
      void (kind === 'dismiss' ? dialog.dismiss() : dialog.accept(text || undefined)).catch(() => undefined)
    })
  },
  async wait(run) {
    await run.ctx.page.waitForTimeout(parseMs(need(run, 'value')))
  },
  async wait_for(run) {
    await run.loc().waitFor({ state: 'visible' })
  },
  async wait_hidden(run) {
    await run.loc().waitFor({ state: 'hidden' })
  },
  async wait_url(run) {
    const fragment = run.value || run.target
    if (!fragment) {
      throw new Error(`Bước ${run.no}: wait_url cần đoạn URL ở cột Giá trị`)
    }
    await run.ctx.page.waitForURL((url) => url.href.includes(fragment))
  },
  async caption(run) {
    await setVideoCaption(run.ctx.page, run.value || run.target)
  },
  async store(run) {
    const name = need(run, 'value').replace(/^\$\{|\}$/g, '').trim()
    run.ctx.vars[name] = await textOf(run.loc())
  },
  async js(run) {
    const code = need(run, 'value')
    const locator = run.locOpt()
    const result = locator
      ? await locator.evaluate((element, source) => new Function('el', source)(element), code)
      : await run.ctx.page.evaluate(code)
    if (result !== undefined && result !== null && typeof result !== 'object') {
      run.ctx.vars.js = String(result)
    }
  },

  // ---------------------------------------------------------------- kiểm tra
  async expect_visible(run) {
    await expect(run.loc()).toBeVisible()
  },
  async expect_hidden(run) {
    await expect(run.loc()).toBeHidden()
  },
  async expect_text(run) {
    const text = need(run, 'value')
    const locator = run.locOpt() ?? run.ctx.page.locator('body')
    await expect(locator).toContainText(text)
  },
  async expect_text_exact(run) {
    await expect(run.loc()).toHaveText(need(run, 'value'))
  },
  async expect_value(run) {
    await expect(run.loc()).toHaveValue(run.value)
  },
  async expect_attr(run) {
    const [attr, expected] = splitPair(need(run, 'value'))
    if (expected === undefined) {
      await expect(run.loc()).toHaveAttribute(attr)
    } else {
      await expect(run.loc()).toHaveAttribute(attr, expected)
    }
  },
  async expect_url(run) {
    const fragment = run.value || run.target
    if (!fragment) {
      throw new Error(`Bước ${run.no}: expect_url cần đoạn URL ở cột Giá trị`)
    }
    await expect(run.ctx.page).toHaveURL(contains(fragment))
  },
  async expect_title(run) {
    await expect(run.ctx.page).toHaveTitle(contains(need(run, 'value')))
  },
  async expect_count(run) {
    const count = Number(need(run, 'value'))
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`Số lượng "${run.value}" không hợp lệ — ghi số nguyên ≥ 0`)
    }
    await expect(run.loc()).toHaveCount(count)
  },
  async expect_enabled(run) {
    await expect(run.loc()).toBeEnabled()
  },
  async expect_disabled(run) {
    await expect(run.loc()).toBeDisabled()
  },
  async expect_checked(run) {
    await expect(run.loc()).toBeChecked()
  },
  async expect_unchecked(run) {
    await expect(run.loc()).not.toBeChecked()
  },
  async expect_css(run) {
    const [prop, expected] = splitPair(need(run, 'value'))
    if (expected === undefined) {
      throw new Error(`Bước ${run.no}: expect_css cần "thuộc tính=giá trị" (vd color=rgb(255, 0, 0))`)
    }
    await expect(run.loc()).toHaveCSS(prop, expected)
  },
  async expect_download(run) {
    const fragment = need(run, 'value')
    const last = run.ctx.lastDownload
    if (!last) {
      throw new Error('Chưa có file nào được tải về trong case này — dùng keyword "download" trước expect_download')
    }
    if (!last.suggestedName.includes(fragment)) {
      throw new Error(`File tải về tên "${last.suggestedName}" không chứa "${fragment}"`)
    }
  },
  async expect_no_horizontal_scroll(run) {
    const size = await run.ctx.page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }))
    if (size.scrollWidth > size.clientWidth + 1) {
      throw new Error(`Trang bị cuộn ngang: nội dung rộng ${size.scrollWidth}px > khung nhìn ${size.clientWidth}px`)
    }
  },
  async expect_in_viewport(run) {
    await expect(run.loc()).toBeInViewport()
  },

  // ---------------------------------------------------------------- evidence
  async screenshot(run) {
    const locator = run.locOpt()
    const mode = run.value.trim().toLowerCase()
    const fullPage = mode === 'viewport' || mode === 'man hinh' || mode === 'màn hình' ? false : true
    const name = locator ? stepSlug(run.no, 'screenshot', run.target) : `${run.no}-screenshot`
    await captureEvidence(run.ctx.page, run.ctx.testInfo, name, {
      locators: locator ? [locator] : [],
      description: run.description,
      fullPage,
      stepLabel: stepLabelOf(run)
    })
    run.captured = true
  },
  async note(run) {
    const content = need(run, 'value')
    const name = run.target ? slugify(run.target) : `${run.no}-ghi-chu`
    await attachTextEvidence(run.ctx.testInfo, name, content)
    run.usedLocator = null
  },
  async attach_file(run) {
    const { ctx } = run
    let file: string
    if (run.value) {
      file = resolveDataFile(ctx, run.value)
    } else if (ctx.lastDownload) {
      if (ctx.lastDownload.attached) {
        // Keyword download đã copy file vào evidence rồi → không đính kèm lần 2 (tránh 04_02_x.csv).
        run.usedLocator = null
        return
      }
      file = ctx.lastDownload.path
    } else {
      throw new Error('attach_file cần đường dẫn file ở cột Giá trị, hoặc phải có file vừa tải về bằng keyword download')
    }
    await attachFileEvidence(ctx.testInfo, file, run.target ? slugify(run.target) : undefined)
    run.usedLocator = null
  },
  async download(run) {
    const { ctx } = run
    const [download] = await Promise.all([ctx.page.waitForEvent('download'), run.loc().click()])
    const failure = await download.failure()
    if (failure) {
      throw new Error(`Tải file thất bại: ${failure}`)
    }
    const suggestedName = download.suggestedFilename() || `download-${Date.now()}`
    const savedPath = ctx.testInfo.outputPath('downloads', suggestedName)
    await download.saveAs(savedPath)
    // Copy vào thư mục evidence của case + đính kèm report.
    await attachFileEvidence(ctx.testInfo, savedPath)
    ctx.lastDownload = { path: savedPath, suggestedName, attached: true }
    ctx.vars.download = suggestedName
  }
}

function normalizeDialogAction(raw: string): 'accept' | 'dismiss' {
  const key = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim()
    .toLowerCase()
  if (['dismiss', 'cancel', 'huy', 'huy bo', 'dong', 'tu choi', 'khong'].includes(key)) {
    return 'dismiss'
  }
  return 'accept'
}
