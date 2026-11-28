/**
 * Bảng keyword mà tester ghi ở cột "Keyword" (DESIGN §3.4).
 * Không phân biệt hoa/thường/dấu; mỗi keyword có alias tiếng Việt và tiếng Anh.
 * Cách CHẠY từng keyword nằm ở executor.ts; file này chỉ mô tả keyword.
 */
import { normalizeKey } from './values'

export type KeywordName =
  // điều hướng
  | 'goto' | 'reload' | 'back' | 'forward' | 'new_tab' | 'switch_tab' | 'close_tab'
  // thao tác
  | 'click' | 'dblclick' | 'right_click' | 'hover' | 'fill' | 'type' | 'clear' | 'press'
  | 'select' | 'check' | 'uncheck' | 'upload' | 'drag' | 'scroll_to' | 'scroll' | 'dialog'
  | 'wait' | 'wait_for' | 'wait_hidden' | 'wait_url' | 'caption' | 'store' | 'js'
  // kiểm tra
  | 'expect_visible' | 'expect_hidden' | 'expect_text' | 'expect_text_exact' | 'expect_value'
  | 'expect_attr' | 'expect_url' | 'expect_title' | 'expect_count' | 'expect_enabled'
  | 'expect_disabled' | 'expect_checked' | 'expect_unchecked' | 'expect_css' | 'expect_download'
  | 'expect_no_horizontal_scroll' | 'expect_in_viewport'
  // evidence
  | 'screenshot' | 'note' | 'attach_file' | 'download'

export type KeywordGroup = 'navigation' | 'action' | 'assert' | 'evidence'

/**
 * Cột "Đối tượng" của keyword là gì:
 *  - locator : phần tử (bắt buộc)
 *  - optional: phần tử, được để trống
 *  - raw     : chuỗi thường (URL, tên phím, số tab…) — không tra từ điển
 *  - none    : không dùng
 */
export type TargetKind = 'locator' | 'optional' | 'raw' | 'none'
export type ValueKind = 'required' | 'optional' | 'none'

export type KeywordSpec = {
  name: KeywordName
  group: KeywordGroup
  target: TargetKind
  value: ValueKind
  /** Thao tác chuột: di con trỏ mượt tới phần tử trước khi làm (khi quay video). */
  mouse: boolean
  /** Tự chụp ảnh sau bước khi evidence.capture = every_step (cột "Chụp ảnh" = Y vẫn ép chụp). */
  autoCapture: boolean
  aliases: string[]
  /** Mô tả tự sinh cho ảnh/video khi cột "Mô tả" trống. */
  describe: (target: string, value: string) => string
  /** 1 dòng hướng dẫn cách ghi (hiện trong bảng lỗi validate). */
  help: string
}

const q = (text: string) => (text ? `"${text}"` : '')

const SPECS: KeywordSpec[] = [
  // ---------------------------------------------------------------- điều hướng
  { name: 'goto', group: 'navigation', target: 'raw', value: 'none', mouse: false, autoCapture: true,
    aliases: ['mở', 'mở trang', 'đi tới', 'truy cập', 'open', 'navigate', 'visit'],
    describe: (t) => `Mở trang ${t}`, help: 'Đối tượng = URL (/login hoặc https://…)' },
  { name: 'reload', group: 'navigation', target: 'none', value: 'none', mouse: false, autoCapture: true,
    aliases: ['tải lại', 'làm mới', 'refresh'], describe: () => 'Tải lại trang', help: 'Không cần đối tượng' },
  { name: 'back', group: 'navigation', target: 'none', value: 'none', mouse: false, autoCapture: true,
    aliases: ['quay lại', 'lùi', 'go back'], describe: () => 'Quay lại trang trước', help: 'Không cần đối tượng' },
  { name: 'forward', group: 'navigation', target: 'none', value: 'none', mouse: false, autoCapture: true,
    aliases: ['tiến', 'đi tiếp', 'go forward'], describe: () => 'Tiến tới trang sau', help: 'Không cần đối tượng' },
  { name: 'new_tab', group: 'navigation', target: 'optional', value: 'optional', mouse: true, autoCapture: true,
    aliases: ['tab mới', 'mở tab mới', 'newtab'],
    describe: (t, v) => (t ? `Bấm ${t} mở tab mới` : `Mở tab mới ${v}`),
    help: 'Đối tượng = phần tử mở tab mới (link target=_blank); trống thì mở tab trắng tới URL ở Giá trị' },
  { name: 'switch_tab', group: 'navigation', target: 'raw', value: 'optional', mouse: false, autoCapture: true,
    aliases: ['chuyển tab', 'đổi tab', 'switchtab'],
    describe: (t, v) => `Chuyển sang tab ${v || t}`, help: 'Giá trị = số thứ tự tab (1, 2, …) hoặc "last"' },
  { name: 'close_tab', group: 'navigation', target: 'none', value: 'none', mouse: false, autoCapture: false,
    aliases: ['đóng tab', 'closetab'], describe: () => 'Đóng tab hiện tại', help: 'Không cần đối tượng' },

  // ---------------------------------------------------------------- thao tác
  { name: 'click', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['bấm', 'nhấn', 'nhấp', 'chạm', 'tap', 'press button'],
    describe: (t) => `Bấm ${t}`, help: 'Đối tượng = phần tử cần bấm' },
  { name: 'dblclick', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['bấm đúp', 'nhấn đúp', 'nhấp đúp', 'double click', 'doubleclick'],
    describe: (t) => `Bấm đúp ${t}`, help: 'Đối tượng = phần tử cần bấm đúp' },
  { name: 'right_click', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['bấm phải', 'chuột phải', 'nhấn phải', 'rightclick', 'context click'],
    describe: (t) => `Bấm chuột phải ${t}`, help: 'Đối tượng = phần tử' },
  { name: 'hover', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['di chuột', 'rê chuột', 'trỏ chuột', 'mouse over'],
    describe: (t) => `Di chuột lên ${t}`, help: 'Đối tượng = phần tử' },
  { name: 'fill', group: 'action', target: 'locator', value: 'optional', mouse: true, autoCapture: true,
    aliases: ['nhập', 'điền', 'input', 'set', 'enter text'],
    describe: (t, v) => `Nhập ${q(v)} vào ${t}`, help: 'Đối tượng = ô nhập; Giá trị = chữ cần nhập' },
  { name: 'type', group: 'action', target: 'locator', value: 'required', mouse: true, autoCapture: true,
    aliases: ['gõ', 'gõ từng ký tự', 'type text'],
    describe: (t, v) => `Gõ ${q(v)} vào ${t}`, help: 'Như fill nhưng gõ từng ký tự (có sự kiện phím)' },
  { name: 'clear', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['xoá', 'xóa', 'xoá nội dung', 'xóa nội dung', 'clear text'],
    describe: (t) => `Xoá nội dung ${t}`, help: 'Đối tượng = ô nhập cần xoá trắng' },
  { name: 'press', group: 'action', target: 'optional', value: 'optional', mouse: false, autoCapture: true,
    aliases: ['nhấn phím', 'bấm phím', 'phím', 'press key', 'key'],
    describe: (t, v) => `Nhấn phím ${v || t}${v && t ? ` tại ${t}` : ''}`,
    help: 'Giá trị = tên phím (Enter, Tab, Control+A…); Đối tượng = phần tử nhận phím (để trống = cả trang)' },
  { name: 'select', group: 'action', target: 'locator', value: 'required', mouse: true, autoCapture: true,
    aliases: ['chọn', 'chọn giá trị', 'select option', 'choose'],
    describe: (t, v) => `Chọn ${q(v)} ở ${t}`, help: 'Đối tượng = ô select; Giá trị = nhãn hoặc value của option' },
  { name: 'check', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['tích', 'đánh dấu', 'tích chọn', 'tick'],
    describe: (t) => `Tích chọn ${t}`, help: 'Đối tượng = checkbox/radio' },
  { name: 'uncheck', group: 'action', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['bỏ tích', 'bỏ đánh dấu', 'bỏ chọn', 'untick'],
    describe: (t) => `Bỏ tích ${t}`, help: 'Đối tượng = checkbox' },
  { name: 'upload', group: 'action', target: 'locator', value: 'required', mouse: false, autoCapture: true,
    aliases: ['tải lên', 'chọn file', 'upload file', 'set file'],
    describe: (t, v) => `Tải lên file ${v} vào ${t}`, help: 'Đối tượng = input file; Giá trị = đường dẫn file trong thư mục data/ (nhiều file cách nhau ";")' },
  { name: 'drag', group: 'action', target: 'locator', value: 'required', mouse: true, autoCapture: true,
    aliases: ['kéo', 'kéo thả', 'drag and drop', 'dragdrop'],
    describe: (t, v) => `Kéo ${t} thả vào ${v}`, help: 'Đối tượng = phần tử kéo; Giá trị = phần tử đích (cũng ghi như Đối tượng)' },
  { name: 'scroll_to', group: 'action', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['cuộn tới', 'cuộn đến', 'scroll to', 'scrollto', 'scroll into view'],
    describe: (t) => `Cuộn tới ${t}`, help: 'Đối tượng = phần tử cần cuộn tới' },
  { name: 'scroll', group: 'action', target: 'none', value: 'required', mouse: false, autoCapture: true,
    aliases: ['cuộn', 'cuộn trang', 'scroll by'],
    describe: (t, v) => `Cuộn trang ${v}px`, help: 'Giá trị = số px (âm = cuộn lên), hoặc "xuống"/"lên"' },
  { name: 'dialog', group: 'action', target: 'none', value: 'optional', mouse: false, autoCapture: false,
    aliases: ['hộp thoại', 'xử lý hộp thoại', 'alert', 'confirm'],
    describe: (t, v) => `Hộp thoại kế tiếp: ${v || 'accept'}`,
    help: 'Giá trị = accept | dismiss | accept:<chữ nhập vào prompt> — đặt TRƯỚC bước làm hiện hộp thoại' },
  { name: 'wait', group: 'action', target: 'none', value: 'required', mouse: false, autoCapture: false,
    aliases: ['chờ', 'đợi', 'sleep', 'pause'],
    describe: (t, v) => `Chờ ${v}`, help: 'Giá trị = mili giây (2000) hoặc giây (2s)' },
  { name: 'wait_for', group: 'action', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['chờ hiện', 'chờ hiển thị', 'đợi hiện', 'đợi hiển thị', 'wait visible', 'wait for visible'],
    describe: (t) => `Chờ ${t} hiển thị`, help: 'Đối tượng = phần tử cần chờ xuất hiện' },
  { name: 'wait_hidden', group: 'action', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['chờ ẩn', 'chờ biến mất', 'đợi ẩn', 'đợi biến mất', 'wait hidden', 'wait for hidden'],
    describe: (t) => `Chờ ${t} biến mất`, help: 'Đối tượng = phần tử cần chờ ẩn đi' },
  { name: 'wait_url', group: 'action', target: 'optional', value: 'optional', mouse: false, autoCapture: true,
    aliases: ['chờ url', 'chờ đường dẫn', 'đợi url', 'wait for url', 'waiturl'],
    describe: (t, v) => `Chờ URL chứa ${q(v || t)}`, help: 'Giá trị (hoặc Đối tượng) = đoạn URL cần chờ' },
  { name: 'caption', group: 'action', target: 'none', value: 'required', mouse: false, autoCapture: false,
    aliases: ['mô tả', 'chú thích', 'thanh mô tả', 'video caption', 'set caption'],
    describe: (t, v) => v, help: 'Giá trị = chữ hiện trên thanh mô tả video (không chụp ảnh)' },
  { name: 'store', group: 'action', target: 'locator', value: 'required', mouse: false, autoCapture: false,
    aliases: ['lưu', 'lưu biến', 'ghi nhớ', 'save', 'remember'],
    describe: (t, v) => `Lưu chữ của ${t} vào biến ${v}`, help: 'Đối tượng = phần tử; Giá trị = tên biến (dùng lại bằng ${tên biến})' },
  { name: 'js', group: 'action', target: 'optional', value: 'required', mouse: false, autoCapture: false,
    aliases: ['chạy js', 'javascript', 'script', 'evaluate', 'run js'],
    describe: (t) => (t ? `Chạy JavaScript trên ${t}` : 'Chạy JavaScript'), help: 'Giá trị = mã JavaScript (có Đối tượng → biến el là phần tử đó)' },

  // ---------------------------------------------------------------- kiểm tra
  { name: 'expect_visible', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra hiển thị', 'hiển thị', 'thấy', 'có hiển thị', 'visible', 'see', 'should see', 'is visible'],
    describe: (t) => `Kiểm tra ${t} hiển thị`, help: 'Đối tượng = phần tử phải nhìn thấy' },
  { name: 'expect_hidden', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra ẩn', 'kiểm tra không hiển thị', 'không hiển thị', 'không thấy', 'ẩn', 'hidden', 'not visible', 'dont see'],
    describe: (t) => `Kiểm tra ${t} không hiển thị`, help: 'Đối tượng = phần tử phải ẩn/không tồn tại' },
  { name: 'expect_text', group: 'assert', target: 'optional', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra text', 'kiểm tra chữ', 'kiểm tra nội dung', 'chứa text', 'chứa chữ', 'có chữ', 'contains text', 'text contains', 'has text'],
    describe: (t, v) => `Kiểm tra ${t || 'trang'} có chữ ${q(v)}`, help: 'Đối tượng = phần tử (trống = cả trang); Giá trị = chữ phải chứa' },
  { name: 'expect_text_exact', group: 'assert', target: 'locator', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra text đúng', 'kiểm tra chữ đúng', 'text đúng', 'chữ đúng bằng', 'text equals', 'exact text', 'has exact text'],
    describe: (t, v) => `Kiểm tra ${t} có chữ đúng bằng ${q(v)}`, help: 'Đối tượng = phần tử; Giá trị = chữ phải bằng đúng' },
  { name: 'expect_value', group: 'assert', target: 'locator', value: 'optional', mouse: false, autoCapture: true,
    aliases: ['kiểm tra giá trị', 'giá trị bằng', 'has value', 'value equals'],
    describe: (t, v) => `Kiểm tra giá trị ${t} = ${q(v)}`, help: 'Đối tượng = ô nhập; Giá trị = giá trị mong đợi' },
  { name: 'expect_attr', group: 'assert', target: 'locator', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra thuộc tính', 'thuộc tính', 'has attribute', 'attribute', 'attr'],
    describe: (t, v) => `Kiểm tra thuộc tính ${v} của ${t}`, help: 'Giá trị = tên=giá trị (vd href=/login) hoặc chỉ tên (phải có thuộc tính)' },
  { name: 'expect_url', group: 'assert', target: 'optional', value: 'optional', mouse: false, autoCapture: true,
    aliases: ['kiểm tra url', 'kiểm tra đường dẫn', 'url chứa', 'url contains', 'url'],
    describe: (t, v) => `Kiểm tra URL chứa ${q(v || t)}`, help: 'Giá trị (hoặc Đối tượng) = đoạn URL phải chứa' },
  { name: 'expect_title', group: 'assert', target: 'none', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra tiêu đề', 'tiêu đề', 'title contains', 'title'],
    describe: (t, v) => `Kiểm tra tiêu đề trang chứa ${q(v)}`, help: 'Giá trị = đoạn tiêu đề trang phải chứa' },
  { name: 'expect_count', group: 'assert', target: 'locator', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra số lượng', 'số lượng', 'đếm', 'count', 'has count'],
    describe: (t, v) => `Kiểm tra ${t} có ${v} phần tử`, help: 'Đối tượng = phần tử (khớp nhiều); Giá trị = số lượng mong đợi' },
  { name: 'expect_enabled', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra bật', 'kiểm tra cho phép', 'đang bật', 'enabled', 'is enabled'],
    describe: (t) => `Kiểm tra ${t} đang bật`, help: 'Đối tượng = nút/ô phải bấm được' },
  { name: 'expect_disabled', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra tắt', 'kiểm tra vô hiệu', 'đang tắt', 'bị mờ', 'disabled', 'is disabled'],
    describe: (t) => `Kiểm tra ${t} bị vô hiệu`, help: 'Đối tượng = nút/ô phải bị khoá' },
  { name: 'expect_checked', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra đã tích', 'đã tích', 'đã chọn', 'checked', 'is checked'],
    describe: (t) => `Kiểm tra ${t} đã tích`, help: 'Đối tượng = checkbox/radio phải đang tích' },
  { name: 'expect_unchecked', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['kiểm tra chưa tích', 'chưa tích', 'chưa chọn', 'unchecked', 'not checked', 'is unchecked'],
    describe: (t) => `Kiểm tra ${t} chưa tích`, help: 'Đối tượng = checkbox/radio phải chưa tích' },
  { name: 'expect_css', group: 'assert', target: 'locator', value: 'required', mouse: false, autoCapture: true,
    aliases: ['kiểm tra css', 'css', 'has css', 'style'],
    describe: (t, v) => `Kiểm tra CSS ${v} của ${t}`, help: 'Giá trị = thuộc tính=giá trị (vd color=rgb(255, 0, 0))' },
  { name: 'expect_download', group: 'assert', target: 'none', value: 'required', mouse: false, autoCapture: false,
    aliases: ['kiểm tra tải về', 'kiểm tra file tải', 'file tải về', 'downloaded', 'download contains'],
    describe: (t, v) => `Kiểm tra file tải về có tên chứa ${q(v)}`, help: 'Giá trị = đoạn tên file; dùng sau keyword download' },
  { name: 'expect_no_horizontal_scroll', group: 'assert', target: 'none', value: 'none', mouse: false, autoCapture: true,
    aliases: ['không cuộn ngang', 'kiểm tra không cuộn ngang', 'không có thanh cuộn ngang', 'no horizontal scroll', 'no hscroll'],
    describe: () => 'Kiểm tra trang không bị cuộn ngang', help: 'Không cần đối tượng (dùng cho responsive)' },
  { name: 'expect_in_viewport', group: 'assert', target: 'locator', value: 'none', mouse: false, autoCapture: true,
    aliases: ['trong màn hình', 'kiểm tra trong màn hình', 'nằm trong khung nhìn', 'in viewport', 'is in viewport'],
    describe: (t) => `Kiểm tra ${t} nằm trong khung nhìn`, help: 'Đối tượng = phần tử phải nằm trong màn hình đang thấy' },

  // ---------------------------------------------------------------- evidence
  { name: 'screenshot', group: 'evidence', target: 'optional', value: 'optional', mouse: false, autoCapture: false,
    aliases: ['chụp ảnh', 'chụp màn hình', 'chụp', 'capture', 'take screenshot'],
    describe: (t) => (t ? `Chụp ảnh ${t}` : 'Chụp ảnh màn hình'), help: 'Đối tượng = vùng khoanh (tuỳ chọn); Giá trị = full (cả trang) hoặc viewport' },
  { name: 'note', group: 'evidence', target: 'optional', value: 'required', mouse: false, autoCapture: false,
    aliases: ['ghi chú', 'ghi chép', 'text evidence', 'attach text'],
    describe: (t, v) => `Ghi chú: ${v}`, help: 'Giá trị = nội dung ghi chú (được lưu thành file .txt kèm report); Đối tượng = tên file (tuỳ chọn)' },
  { name: 'attach_file', group: 'evidence', target: 'optional', value: 'optional', mouse: false, autoCapture: false,
    aliases: ['đính kèm', 'đính kèm file', 'attach', 'attachfile'],
    describe: (t, v) => `Đính kèm file ${v || 'vừa tải về'}`, help: 'Giá trị = đường dẫn file (trong data/) hoặc trống = file vừa tải về; Đối tượng = tên hiển thị (tuỳ chọn)' },
  { name: 'download', group: 'evidence', target: 'locator', value: 'none', mouse: true, autoCapture: true,
    aliases: ['tải về', 'tải xuống', 'tải file', 'download file'],
    describe: (t) => `Bấm ${t} và tải file về`, help: 'Đối tượng = nút/link tải file; file được lưu vào evidence của case' }
]

/** Bảng keyword theo tên chuẩn. */
export const KEYWORDS: Record<KeywordName, KeywordSpec> = Object.fromEntries(
  SPECS.map((spec) => [spec.name, spec])
) as Record<KeywordName, KeywordSpec>

/** Danh sách tên chuẩn theo thứ tự tài liệu. */
export const KEYWORD_NAMES: KeywordName[] = SPECS.map((spec) => spec.name)

/** "Kiểm tra hiển thị" → "kiem_tra_hien_thi" (khoá tra alias). */
function aliasKey(text: string): string {
  return normalizeKey(text).replace(/ /g, '_')
}

const ALIAS_TABLE: Map<string, KeywordName> = (() => {
  const table = new Map<string, KeywordName>()
  for (const spec of SPECS) {
    table.set(aliasKey(spec.name), spec.name)
    for (const alias of spec.aliases) {
      table.set(aliasKey(alias), spec.name)
    }
  }
  return table
})()

/**
 * Chuẩn hoá chữ ở cột Keyword về tên chuẩn; không nhận ra → undefined.
 * Nhận cả "Click", "BẤM", "kiểm tra hiển thị", "assert_visible", "verify visible".
 */
export function normalizeKeyword(raw: string): KeywordName | undefined {
  let key = aliasKey(raw ?? '')
  if (!key) {
    return undefined
  }
  const direct = ALIAS_TABLE.get(key)
  if (direct) {
    return direct
  }
  // assert_* / verify_* / should_* / should_be_* → expect_*
  key = key.replace(/^(assert|verify|should|should_be|check_that)_/, 'expect_')
  return ALIAS_TABLE.get(key)
}

/** Tra spec của keyword (đã chuẩn hoá hoặc chưa). */
export function keywordSpec(raw: string): KeywordSpec | undefined {
  const name = normalizeKeyword(raw)
  return name ? KEYWORDS[name] : undefined
}

/** Gợi ý keyword gần giống khi tester gõ sai (so khớp đơn giản theo tiền tố/chứa). */
export function suggestKeywords(raw: string, limit = 5): string[] {
  const key = aliasKey(raw)
  if (!key) {
    return []
  }
  const scored: { name: string; score: number }[] = []
  for (const [alias, name] of ALIAS_TABLE) {
    let score = 0
    if (alias.startsWith(key) || key.startsWith(alias)) {
      score = 3
    } else if (alias.includes(key) || key.includes(alias)) {
      score = 2
    } else if (alias.slice(0, 3) === key.slice(0, 3)) {
      score = 1
    }
    if (score) {
      scored.push({ name, score })
    }
  }
  const unique: string[] = []
  for (const item of scored.sort((a, b) => b.score - a.score)) {
    if (!unique.includes(item.name)) {
      unique.push(item.name)
    }
  }
  return unique.slice(0, limit)
}
