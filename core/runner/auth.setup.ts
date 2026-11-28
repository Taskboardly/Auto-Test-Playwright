/**
 * Project `setup`: đăng nhập MỖI role 1 lần theo `roles.<r>.login` trong config.yaml,
 * lưu session vào state/<project>/<role>.json để các cell có role dùng lại (DESIGN §4, F-15/F-37).
 *
 * Import `test as setup` từ @playwright/test (không qua base.fixture → không chụp ảnh cuối, như bộ cũ).
 */
import { test as setup } from '@playwright/test'
import { readResolvedFromEnv } from '../config/load-project'
import { stateFilePath } from './build-config'
import { rolesInCells } from './matrix'
import { loginRole } from './role-login'

const resolved = readResolvedFromEnv()
const { config } = resolved

for (const role of rolesInCells(resolved.cells)) {
  setup(`Đăng nhập role ${role}`, async ({ page }, testInfo) => {
    await loginRole(page, testInfo, role)
    await page.context().storageState({ path: stateFilePath(config.name, role) })
  })
}

// Role thiếu biến env: vẫn hiện 1 dòng skip trong report kèm lý do (như F-37/F-38 bộ cũ)
for (const { role, missing } of resolved.droppedRoles) {
  setup(`Đăng nhập role ${role}`, async () => {
    setup.skip(true, `Chưa cấu hình ${missing.join(' / ')} trong env file — case dùng role ${role} sẽ không chạy.`)
  })
}
