# Auto-Test-Playwright

Bộ test E2E (Playwright, keyword-driven) cho Taskboardly. Cần Node.js >= 20.

## Cài đặt

```bash
npm ci
npx playwright install chromium
cp projects/taskboardly/env/.env.example projects/taskboardly/env/dev.env
```

- Điền `E2E_BASE_URL` và tài khoản test vào `dev.env` (không commit).
- Sửa `projects/taskboardly/data/taskboardly.yaml` (board, card, tên user) cho khớp database đang test.

## Chạy

```bash
npm run list -- --project taskboardly
```

```bash
npm run test -- --project taskboardly --env dev --tag smoke --yes
```

```bash
npm run test -- --project taskboardly --env dev --all --yes
```

- Test case: `projects/taskboardly/test-cases/` (cách viết: [README](projects/taskboardly/test-cases/README.md)).
- Kết quả sinh ra ở `evidence/`, `playwright-report*/`, `test-results*/` (đã gitignore).
