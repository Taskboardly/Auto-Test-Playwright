# Auto-Test-Playwright

Bộ test E2E (Playwright, keyword-driven) cho Taskboardly. Cần Node.js >= 20.

## Cài đặt

```bash
npm ci
npx playwright install chromium
cp projects/backlog/env/.env.example projects/backlog/env/dev.env
```

- Điền `E2E_BASE_URL` và tài khoản test vào `dev.env` (không commit).
- Sửa `projects/backlog/data/backlog.yaml` (board, card, tên user) cho khớp database đang test.

## Chạy

```bash
npm run list -- --project backlog
```

```bash
npm run test -- --project backlog --env dev --tag smoke --yes
```

```bash
npm run test -- --project backlog --env dev --all --yes
```

- Test case: `projects/backlog/test-cases/` (cách viết: [README](projects/backlog/test-cases/README.md)).
- Kết quả sinh ra ở `evidence/`, `playwright-report*/`, `test-results*/` (đã gitignore).
