/**
 * KHÔNG sửa tay file này. Toàn bộ cấu hình nằm ở projects/<dự án>/config.yaml + env file;
 * core/runner/build-config.ts sinh project Playwright theo ma trận role × viewport × zoom.
 *
 * Không `import 'dotenv/config'`: env file do CLI (npm run test) chọn và truyền qua E2E_ENV_FILE.
 * Biến bắt buộc: E2E_PROJECT (tên thư mục trong projects/). Tuỳ chọn: E2E_ENV_FILE.
 */
import { defineConfig } from '@playwright/test'
import { listProjects, resolveProjectSync } from './core/config/load-project'
import { buildPlaywrightConfig } from './core/runner/build-config'

const projectName = process.env.E2E_PROJECT?.trim()
if (!projectName) {
  const available = listProjects()
  throw new Error(
    'Thiếu biến E2E_PROJECT (tên dự án cần chạy).\n' +
      '  Cách chạy chuẩn: `npm run test` (hoặc ./run.sh, run.bat) → menu chọn dự án / môi trường / case.\n' +
      '  Chạy thẳng Playwright: E2E_PROJECT=<dự án> E2E_ENV_FILE=<tên env> npx playwright test\n' +
      (available.length ? `  Dự án hiện có: ${available.join(', ')}` : '  Chưa có dự án nào trong projects/ (copy projects/_template/).')
  )
}

const resolved = resolveProjectSync(projectName, process.env.E2E_ENV_FILE?.trim() || undefined)

export default defineConfig(buildPlaywrightConfig(resolved))
