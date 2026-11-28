# test-cases/ — cách viết test case (không cần code)

Mỗi dự án đặt file test case ở đây. Hỗ trợ 3 định dạng, chọn 1 là đủ:

| Định dạng | File | Ghi chú |
|---|---|---|
| Excel | `cases.xlsx` (mẫu: `cases.example.xlsx`) | 2 sheet cố định `cases` + `steps`. **Đóng file Excel trước khi chạy.** |
| YAML | `cases.yaml` (mẫu: `cases.example.yaml`) | Cùng nội dung với Excel, dễ xem diff trên git. |
| CSV | `<tên>.cases.csv` + `<tên>.steps.csv` | 2 file, cột y hệt 2 sheet Excel. Có BOM/UTF-8, phân cách `,` `;` hoặc tab. |

File nào được nạp do `config.yaml → test_cases` quyết định (mặc định khung mẫu chỉ nạp `*.xlsx`). Có thể tách nhiều file (theo màn), nhưng **Mã case không được trùng** giữa các file.

Trước khi chạy, bộ test tự **kiểm tra file** (cột thiếu, keyword sai, phần tử không có trong từ điển…) và in bảng lỗi tiếng Việt kèm số dòng — sửa xong chạy lại, không cần hỏi dev.

---

## 1. Sheet `cases` — mỗi dòng 1 case

| Cột | Bắt buộc | Ý nghĩa | Ví dụ |
|---|---|---|---|
| **Mã case** | ✔ | Mã duy nhất; là tên thư mục evidence và mã hiện trong report. | `TC-001`, `ABC_DEV-12_TC03` |
| **Màn hình** | | Tên màn để report gom nhóm. | `Đăng nhập` |
| **Tên case** | ✔ | Tên ngắn gọn. Tên test sinh ra: `Mã case \| Màn hình — Tên case`. | `Đăng nhập đúng tài khoản` |
| **Kỳ vọng** | | Kết quả mong đợi theo spec/sheet QA — hiện ở cột KỲ VỌNG (THEO SPEC) của report. | `Vào được dashboard` |
| **Role** | | Tên role trong `config.yaml → roles` (đã đăng nhập sẵn). Trống = không đăng nhập. | `user`, `admin` |
| **Viewports** | | Ghi đè viewport cho case này, cách nhau `;`. Trống = theo config dự án. Tên preset, `RộngxCao` hoặc tên trong `responsive.custom`. | `desktop-1920x1080; mobile-375x812` |
| **Zooms** | | Ghi đè mức zoom (%) cho case này, cách nhau `;`. Trống = theo config dự án. | `100; 150` |
| **Tags** | | Nhãn để chạy theo nhóm (`--tag smoke`), cách nhau `;`. | `smoke; login` |
| **Bỏ qua (lý do)** | | Có chữ → case **SKIP**, chữ là lý do (hiện trong `summary.md` và report). | `Chờ API mới` |

Preset viewport có sẵn: `desktop-1920x1080`, `desktop-1440x900`, `desktop-1366x768`, `desktop-1280x720`, `tablet-1024x1366`, `tablet-768x1024`, `mobile-375x812`, `mobile-375x768`, `mobile-390x844`.
Ghi `Viewports` = 3 giá trị và `Zooms` = 3 giá trị → case chạy 3 × 3 = 9 lần, evidence tách thư mục `<Mã case>/<viewport>/z<zoom>/`.

## 2. Sheet `steps` — mỗi dòng 1 bước

| Cột | Bắt buộc | Ý nghĩa | Ví dụ |
|---|---|---|---|
| **Mã case** | ✔ | Case mà bước này thuộc về (phải có trong sheet `cases`). | `TC-001` |
| **Bước** | ✔ | Số thứ tự 1, 2, 3… (thứ tự chạy). | `1` |
| **Keyword** | ✔ | Hành động — xem bảng mục 4. Không phân biệt hoa/thường, ghi tiếng Việt cũng được (`bấm` = `click`). | `click` |
| **Đối tượng** | tuỳ keyword | Phần tử trên trang (mục 3) hoặc URL (với `goto`). | `login.submit`, `/login` |
| **Giá trị** | tuỳ keyword | Chữ nhập / giá trị so sánh / tham số. Được dùng biến (mục 5). | `${env.E2E_USER_NAME}` |
| **Mô tả** | | Caption có dấu hiện trên ảnh, video và trong evidence.docx. Trống = tự sinh từ keyword + đối tượng. | `Nhập tài khoản` |
| **Chụp ảnh** | | `Y` = chụp sau bước này; `N` = không chụp; trống = theo `config.yaml → evidence.capture`. Bước lỗi luôn chụp cả trang. | `Y` |

Tên file ảnh tự sinh: `NN_<keyword>-<đối-tượng>.jpg` (không dấu), ảnh cuối cùng `NN_ket-qua-cuoi_PASS.jpg` / `_FAIL.jpg`.

## 3. Cột "Đối tượng" — chỉ phần tử thế nào

| Cách ghi | Ý nghĩa | Ví dụ |
|---|---|---|
| `màn.phần_tử` | Tra từ điển `elements/*.yaml` (cách khuyên dùng). | `login.username` |
| `màn.phần_tử(a, b)` | Từ điển có tham số `{0}`, `{1}`. | `list.row_by_name(Nguyễn Văn A)`, `list.cell(3, 2)` |
| `css=…` | CSS selector trực tiếp. | `css=#btn-save` |
| `xpath=…` | XPath trực tiếp. | `xpath=//button[.='Lưu']` |
| `text=…` | Theo chữ hiển thị (chứa). Có ngoặc kép = khớp đúng. | `text=Lưu thành công`, `text="Lưu"` |
| `role=…[name=…]` | Theo vai trò ARIA + tên. | `role=button[name=Đăng nhập]` |
| `label=…` / `placeholder=…` / `testid=…` | Theo label, chữ mờ, `data-testid`. | `label=Họ tên` |
| chuỗi thường | Tìm theo chữ hiển thị. | `Đăng nhập` |
| `/đường-dẫn` hoặc `https://…` | URL (chỉ với `goto`, `expect_url`, `wait_url`). | `/dashboard` |

## 4. Bảng keyword (cột "Keyword")

Không phân biệt hoa/thường/dấu; cột **Alias** là cách ghi khác cùng nghĩa (ghi `bấm` hay `click` đều được).
Keyword `expect_*` mà sai → case **FAIL**, tự chụp ảnh cả trang viền đỏ rồi dừng case.

### Điều hướng

| Keyword | Alias tiếng Việt / khác | Đối tượng | Giá trị | Cách ghi |
|---|---|---|---|---|
| `goto` | mở, mở trang, đi tới, truy cập | chuỗi thường | — | Đối tượng = URL (/login hoặc https://…) |
| `reload` | tải lại, làm mới, refresh | — | — | Không cần đối tượng |
| `back` | quay lại, lùi, go back | — | — | Không cần đối tượng |
| `forward` | tiến, đi tiếp, go forward | — | — | Không cần đối tượng |
| `new_tab` | tab mới, mở tab mới, newtab | phần tử (tuỳ chọn) | tuỳ chọn | Đối tượng = phần tử mở tab mới (link target=_blank); trống thì mở tab trắng tới URL ở Giá trị |
| `switch_tab` | chuyển tab, đổi tab, switchtab | chuỗi thường | tuỳ chọn | Giá trị = số thứ tự tab (1, 2, …) hoặc "last" |
| `close_tab` | đóng tab, closetab | — | — | Không cần đối tượng |

### Thao tác

| Keyword | Alias tiếng Việt / khác | Đối tượng | Giá trị | Cách ghi |
|---|---|---|---|---|
| `click` | bấm, nhấn, nhấp, chạm | phần tử (bắt buộc) | — | Đối tượng = phần tử cần bấm |
| `dblclick` | bấm đúp, nhấn đúp, nhấp đúp, double click | phần tử (bắt buộc) | — | Đối tượng = phần tử cần bấm đúp |
| `right_click` | bấm phải, chuột phải, nhấn phải, rightclick | phần tử (bắt buộc) | — | Đối tượng = phần tử |
| `hover` | di chuột, rê chuột, trỏ chuột, mouse over | phần tử (bắt buộc) | — | Đối tượng = phần tử |
| `fill` | nhập, điền, input, set | phần tử (bắt buộc) | tuỳ chọn | Đối tượng = ô nhập; Giá trị = chữ cần nhập |
| `type` | gõ, gõ từng ký tự, type text | phần tử (bắt buộc) | bắt buộc | Như fill nhưng gõ từng ký tự (có sự kiện phím) |
| `clear` | xoá, xóa, xoá nội dung, xóa nội dung | phần tử (bắt buộc) | — | Đối tượng = ô nhập cần xoá trắng |
| `press` | nhấn phím, bấm phím, phím, press key | phần tử (tuỳ chọn) | tuỳ chọn | Giá trị = tên phím (Enter, Tab, Control+A…); Đối tượng = phần tử nhận phím (để trống = cả trang) |
| `select` | chọn, chọn giá trị, select option, choose | phần tử (bắt buộc) | bắt buộc | Đối tượng = ô select; Giá trị = nhãn hoặc value của option |
| `check` | tích, đánh dấu, tích chọn, tick | phần tử (bắt buộc) | — | Đối tượng = checkbox/radio |
| `uncheck` | bỏ tích, bỏ đánh dấu, bỏ chọn, untick | phần tử (bắt buộc) | — | Đối tượng = checkbox |
| `upload` | tải lên, chọn file, upload file, set file | phần tử (bắt buộc) | bắt buộc | Đối tượng = input file; Giá trị = đường dẫn file trong thư mục data/ (nhiều file cách nhau ";") |
| `drag` | kéo, kéo thả, drag and drop, dragdrop | phần tử (bắt buộc) | bắt buộc | Đối tượng = phần tử kéo; Giá trị = phần tử đích (cũng ghi như Đối tượng) |
| `scroll_to` | cuộn tới, cuộn đến, scroll to, scrollto | phần tử (bắt buộc) | — | Đối tượng = phần tử cần cuộn tới |
| `scroll` | cuộn, cuộn trang, scroll by | — | bắt buộc | Giá trị = số px (âm = cuộn lên), hoặc "xuống"/"lên" |
| `dialog` | hộp thoại, xử lý hộp thoại, alert, confirm | — | tuỳ chọn | Giá trị = accept \| dismiss \| accept:<chữ nhập vào prompt> — đặt TRƯỚC bước làm hiện hộp thoại |
| `wait` | chờ, đợi, sleep, pause | — | bắt buộc | Giá trị = mili giây (2000) hoặc giây (2s) |
| `wait_for` | chờ hiện, chờ hiển thị, đợi hiện, đợi hiển thị | phần tử (bắt buộc) | — | Đối tượng = phần tử cần chờ xuất hiện |
| `wait_hidden` | chờ ẩn, chờ biến mất, đợi ẩn, đợi biến mất | phần tử (bắt buộc) | — | Đối tượng = phần tử cần chờ ẩn đi |
| `wait_url` | chờ url, chờ đường dẫn, đợi url, wait for url | phần tử (tuỳ chọn) | tuỳ chọn | Giá trị (hoặc Đối tượng) = đoạn URL cần chờ |
| `caption` | mô tả, chú thích, thanh mô tả, video caption | — | bắt buộc | Giá trị = chữ hiện trên thanh mô tả video (không chụp ảnh) |
| `store` | lưu, lưu biến, ghi nhớ, save | phần tử (bắt buộc) | bắt buộc | Đối tượng = phần tử; Giá trị = tên biến (dùng lại bằng ${tên biến}) |
| `js` | chạy js, javascript, script, evaluate | phần tử (tuỳ chọn) | bắt buộc | Giá trị = mã JavaScript (có Đối tượng → biến el là phần tử đó) |

### Kiểm tra (fail → case FAIL, chụp cả trang)

| Keyword | Alias tiếng Việt / khác | Đối tượng | Giá trị | Cách ghi |
|---|---|---|---|---|
| `expect_visible` | kiểm tra hiển thị, hiển thị, thấy, có hiển thị | phần tử (bắt buộc) | — | Đối tượng = phần tử phải nhìn thấy |
| `expect_hidden` | kiểm tra ẩn, kiểm tra không hiển thị, không hiển thị, không thấy | phần tử (bắt buộc) | — | Đối tượng = phần tử phải ẩn/không tồn tại |
| `expect_text` | kiểm tra text, kiểm tra chữ, kiểm tra nội dung, chứa text | phần tử (tuỳ chọn) | bắt buộc | Đối tượng = phần tử (trống = cả trang); Giá trị = chữ phải chứa |
| `expect_text_exact` | kiểm tra text đúng, kiểm tra chữ đúng, text đúng, chữ đúng bằng | phần tử (bắt buộc) | bắt buộc | Đối tượng = phần tử; Giá trị = chữ phải bằng đúng |
| `expect_value` | kiểm tra giá trị, giá trị bằng, has value, value equals | phần tử (bắt buộc) | tuỳ chọn | Đối tượng = ô nhập; Giá trị = giá trị mong đợi |
| `expect_attr` | kiểm tra thuộc tính, thuộc tính, has attribute, attribute | phần tử (bắt buộc) | bắt buộc | Giá trị = tên=giá trị (vd href=/login) hoặc chỉ tên (phải có thuộc tính) |
| `expect_url` | kiểm tra url, kiểm tra đường dẫn, url chứa, url contains | phần tử (tuỳ chọn) | tuỳ chọn | Giá trị (hoặc Đối tượng) = đoạn URL phải chứa |
| `expect_title` | kiểm tra tiêu đề, tiêu đề, title contains, title | — | bắt buộc | Giá trị = đoạn tiêu đề trang phải chứa |
| `expect_count` | kiểm tra số lượng, số lượng, đếm, count | phần tử (bắt buộc) | bắt buộc | Đối tượng = phần tử (khớp nhiều); Giá trị = số lượng mong đợi |
| `expect_enabled` | kiểm tra bật, kiểm tra cho phép, đang bật, enabled | phần tử (bắt buộc) | — | Đối tượng = nút/ô phải bấm được |
| `expect_disabled` | kiểm tra tắt, kiểm tra vô hiệu, đang tắt, bị mờ | phần tử (bắt buộc) | — | Đối tượng = nút/ô phải bị khoá |
| `expect_checked` | kiểm tra đã tích, đã tích, đã chọn, checked | phần tử (bắt buộc) | — | Đối tượng = checkbox/radio phải đang tích |
| `expect_unchecked` | kiểm tra chưa tích, chưa tích, chưa chọn, unchecked | phần tử (bắt buộc) | — | Đối tượng = checkbox/radio phải chưa tích |
| `expect_css` | kiểm tra css, css, has css, style | phần tử (bắt buộc) | bắt buộc | Giá trị = thuộc tính=giá trị (vd color=rgb(255, 0, 0)) |
| `expect_download` | kiểm tra tải về, kiểm tra file tải, file tải về, downloaded | — | bắt buộc | Giá trị = đoạn tên file; dùng sau keyword download |
| `expect_no_horizontal_scroll` | không cuộn ngang, kiểm tra không cuộn ngang, không có thanh cuộn ngang, no horizontal scroll | — | — | Không cần đối tượng (dùng cho responsive) |
| `expect_in_viewport` | trong màn hình, kiểm tra trong màn hình, nằm trong khung nhìn, in viewport | phần tử (bắt buộc) | — | Đối tượng = phần tử phải nằm trong màn hình đang thấy |

### Bằng chứng

| Keyword | Alias tiếng Việt / khác | Đối tượng | Giá trị | Cách ghi |
|---|---|---|---|---|
| `screenshot` | chụp ảnh, chụp màn hình, chụp, capture | phần tử (tuỳ chọn) | tuỳ chọn | Đối tượng = vùng khoanh (tuỳ chọn); Giá trị = full (cả trang) hoặc viewport |
| `note` | ghi chú, ghi chép, text evidence, attach text | phần tử (tuỳ chọn) | bắt buộc | Giá trị = nội dung ghi chú (được lưu thành file .txt kèm report); Đối tượng = tên file (tuỳ chọn) |
| `attach_file` | đính kèm, đính kèm file, attach, attachfile | phần tử (tuỳ chọn) | tuỳ chọn | Giá trị = đường dẫn file (trong data/) hoặc trống = file vừa tải về; Đối tượng = tên hiển thị (tuỳ chọn) |
| `download` | tải về, tải xuống, tải file, download file | phần tử (bắt buộc) | — | Đối tượng = nút/link tải file; file được lưu vào evidence của case |

Ghi sai keyword → bảng lỗi gợi ý keyword gần giống. Cũng nhận `assert_visible` / `verify visible` / `should be visible` = `expect_visible`.

## 5. Biến trong cột "Giá trị" (và "Đối tượng")

| Cách ghi | Lấy từ | Ví dụ |
|---|---|---|
| `${env.TÊN_BIẾN}` | File env đang chọn (`env/dev.env`) hoặc biến shell. | `${env.E2E_USER_NAME}` |
| `${data.a.b}` | `data/*.yaml` (đường dẫn bằng dấu chấm, mảng `[0]`). | `${data.accounts.wrong.username}`, `${data.products[0].name}` |
| `${tên_biến}` | Biến do keyword `store` lưu trước đó trong cùng case. | `${ten_dong_1}` |
| `${random:6}` | Chuỗi số ngẫu nhiên (mặc định 6 ký tự). | `user${random:4}@test.com` |
| `${today:YYYY/MM/DD}` | Ngày hôm nay theo định dạng (mặc định `YYYY-MM-DD`). | `${today:DD/MM/YYYY}` |
| `${now}` | Ngày giờ hiện tại `YYYY-MM-DD HH:mm:ss` (có thể `${now:HHmmss}`). | `Ghi chú ${now}` |

Thiếu biến → báo lỗi nêu rõ tên biến và file env cần thêm.

## 6. Ví dụ đầy đủ (3 case trong `cases.example.xlsx`)

**Sheet `cases`**

| Mã case | Màn hình | Tên case | Kỳ vọng | Role | Viewports | Zooms | Tags | Bỏ qua (lý do) |
|---|---|---|---|---|---|---|---|---|
| TC-001 | Trang chủ | Mở trang chủ | Trang chủ hiển thị tiêu đề và ô tìm kiếm | | | | smoke | |
| TC-002 | Đăng nhập | Đăng nhập sai mật khẩu | Hiện thông báo lỗi, vẫn ở trang đăng nhập | | | | smoke; login | |
| TC-003 | Danh sách | Lọc danh sách theo trạng thái (responsive) | Bảng chỉ còn dòng đúng trạng thái; không cuộn ngang | user | desktop-1920x1080; mobile-375x812 | 100; 150 | list; responsive | Màn danh sách chưa có trên môi trường dev |

**Sheet `steps`** (trích)

| Mã case | Bước | Keyword | Đối tượng | Giá trị | Mô tả | Chụp ảnh |
|---|---|---|---|---|---|---|
| TC-002 | 1 | goto | /login | | Mở màn đăng nhập | Y |
| TC-002 | 2 | fill | login.username | ${data.accounts.wrong.username} | Nhập tài khoản không tồn tại | |
| TC-002 | 3 | fill | login.password | ${data.accounts.wrong.password} | Nhập mật khẩu sai | |
| TC-002 | 4 | click | login.submit | | Bấm Đăng nhập | |
| TC-002 | 5 | expect_visible | login.error | | Hiện thông báo lỗi | Y |
| TC-002 | 6 | expect_url | | /login | Vẫn ở trang đăng nhập | |
| TC-003 | 7 | store | list.cell(1, 2) | ten_dong_1 | Lưu tên ở dòng 1 vào biến | |
| TC-003 | 8 | note | | Dòng đầu tiên sau khi lọc: ${ten_dong_1} | Ghi chú tên dòng 1 | |

Cùng nội dung dạng YAML: xem `cases.example.yaml` (mỗi bước có thể viết gọn `"click | login.submit | | Bấm Đăng nhập"`).

## 7. Mẹo

- Bước mở tab mới: `new_tab` + phần tử link → các bước sau chạy trên tab mới; `close_tab` rồi `switch_tab` giá trị `1` để quay về.
- Alert/confirm: đặt `dialog` (accept/dismiss) **trước** bước bấm nút làm hiện hộp thoại.
- Tải file: `download` + nút → file tải về tự được copy vào evidence; `expect_download` tên file để kiểm tên. `attach_file` chỉ cần khi muốn đính file khác (Giá trị = đường dẫn trong `data/`).
- Case responsive: chỉ cần ghi `Viewports`/`Zooms` ở sheet `cases`, thêm bước `expect_no_horizontal_scroll` / `expect_in_viewport`.
- `expect_in_viewport` nên đặt **ngay sau** `goto`: ảnh chụp của bước có khoanh phần tử sẽ cuộn phần tử đó vào giữa màn (để video/ảnh nhìn rõ), nên phần tử ở đầu trang có thể bị đẩy khỏi khung nhìn nếu kiểm sau một bước khoanh phần tử ở cuối trang. Cần kiểm lại sau khi cuộn thì dùng `scroll_to` trước.
- Chạy 1 case để thử: `npm run test -- --project <dự án> --env dev --case TC-001 --video on`.
