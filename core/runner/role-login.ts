/**
 * Đăng nhập 1 role theo `roles.<r>.login` trong config.yaml — dùng chung cho project `setup`
 * (auth.setup.ts) và cho phiên riêng của từng worker (fixtures/base.fixture.ts).
 */
import type { Page, TestInfo } from '@playwright/test'
import { readResolvedFromEnv } from '../config/load-project'
import type { ResolvedProject, Step } from '../config/types'
import { runSteps } from '../keyword/executor'
import { loadData, loadElements } from '../keyword/loaders'

interface LoginDeps {
  resolved: ResolvedProject
  elements: ReturnType<typeof loadElements>
  data: ReturnType<typeof loadData>
}

let cached: LoginDeps | undefined

function deps(): LoginDeps {
  if (!cached) {
    const resolved = readResolvedFromEnv()
    cached = {
      resolved,
      elements: loadElements({ root: resolved.root, config: resolved.config }),
      data: loadData({ root: resolved.root, config: resolved.config })
    }
  }
  return cached
}

function checkStep(no: number, keyword: string, target: string): Step {
  return { no, keyword, target, value: '', description: '' }
}

/** Role có khai trong config.yaml của dự án đang chạy không. */
export function isConfiguredRole(role: string): boolean {
  return Boolean(deps().resolved.config.roles[role])
}

/** Chạy login.steps của role trên `page` rồi kiểm tra login.success; lỗi → ném kèm gợi ý cấu hình. */
export async function loginRole(page: Page, testInfo: TestInfo, role: string): Promise<void> {
  const { resolved, elements, data } = deps()
  const { config } = resolved
  const login = config.roles[role].login
  const ctx = { page, testInfo, resolved, elements, data, vars: {} as Record<string, string> }
  const hint = login.failure_hint ? `\nGợi ý: ${login.failure_hint}` : ''

  await page.goto(login.url)
  await runSteps(ctx, login.steps, { capture: false })

  // Kiểm tra đăng nhập thành công bằng chính keyword expect_* (url_contains / visible)
  const checks: Step[] = []
  let no = login.steps.length
  if (login.success.url_contains) checks.push(checkStep(++no, 'expect_url', login.success.url_contains))
  if (login.success.visible) checks.push(checkStep(++no, 'expect_visible', login.success.visible))
  try {
    await runSteps(ctx, checks, { capture: false })
  } catch (error) {
    const expected = [
      login.success.url_contains ? `URL chứa "${login.success.url_contains}"` : '',
      login.success.visible ? `phần tử "${login.success.visible}" hiển thị` : ''
    ]
      .filter(Boolean)
      .join(' và ')
    throw new Error(
      `Đăng nhập role "${role}" thất bại: sau khi chạy login.steps không thấy ${expected} ` +
        `(đang ở ${page.url()}). Kiểm tra account trong env file (${config.roles[role].required_env.join(', ') || 'không khai required_env'}) ` +
        `và roles.${role}.login trong config.yaml.${hint}\nLỗi gốc: ${(error as Error).message}`
    )
  }
}
