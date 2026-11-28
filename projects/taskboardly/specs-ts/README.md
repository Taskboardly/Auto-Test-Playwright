# specs-ts/ — spec TypeScript cho dev (lối thoát khi keyword không đủ)

Tester bình thường **không cần** thư mục này: viết case bằng Excel/YAML trong `test-cases/` là đủ.
Dev dùng thư mục này khi 1 case cần logic mà keyword không tả được (gọi API, so sánh file phức tạp, vòng lặp…).

## Cách dùng

1. Copy `example.spec.ts.disabled` → `<tên>.spec.ts` (bỏ đuôi `.disabled`) — mọi file `specs-ts/**/*.spec.ts` được chạy cùng test case keyword.
2. Import từ `core/` như thư viện (đường dẫn tương đối `../../../core/...`):
   - `test`, `expect` từ `core/fixtures/base.fixture` — tự có: thanh mô tả video, con trỏ giả, ảnh kết quả cuối PASS/FAIL, log request, error.txt.
   - `captureEvidence(page, testInfo, 'slug', { locators, description, fullPage, status })` — chụp ảnh khoanh vùng từng bước.
   - `attachTextEvidence(testInfo, 'ten', 'noi dung')` / `attachFileEvidence(testInfo, duongDanFile)` — đính kèm text/file.
   - `expectedResult(testInfo, 'kỳ vọng theo sheet')` — hiện ở cột KỲ VỌNG (THEO SPEC) của report.
   - `setVideoCaption(page, 'chữ trên thanh mô tả')` — đổi caption video giữa chừng.
3. **Tên test bắt buộc** dạng `` `<Mã case> | <Màn hình> — <Tên case>` `` (vd `TC-101 | Đăng nhập — Đăng nhập đúng`) để report gom theo màn và evidence đặt đúng thư mục `<Mã case>`.
4. Spec TS chạy trên **cell mặc định** của dự án (viewport_default, zoom 100, không đăng nhập). Cần session đăng nhập → tự gọi `page.goto('/login')` + fill trong spec, hoặc dùng `test.use({ storageState: 'state/<dự án>/<role>.json' })` sau khi project `setup` đã chạy.
5. Kiểm: `npm run typecheck` rồi chạy `npm run test -- --project <dự án> --env dev --all --yes`.

## Quy ước

- Không hard-code URL/tài khoản: đọc `process.env.E2E_BASE_URL`, `process.env.E2E_USER_NAME`… (từ file env đang chọn).
- Mỗi bước quan trọng 1 `captureEvidence` với `description` tiếng Việt có dấu — đó là caption trên ảnh/video/docx.
- Assertion dùng `expect` của Playwright; fail → fixture tự chụp ảnh `_FAIL` viền đỏ.
