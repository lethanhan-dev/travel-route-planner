# Travel Route Planner — Master Roadmap & Product Summary

Cập nhật: 2026-12-20 · Baseline: `main` (`770539b`)

## 1. Tính năng chính đã hoàn thành (Live trên Production)
- **Quản lý chuyến đi & địa điểm:** Tạo/sửa/xóa chuyến đi, chọn điểm xuất phát (Base), thêm điểm qua tìm kiếm địa danh (Photon + Nominatim + sẵn Goong), dán link Google Maps (có chống SSRF), chấm trực tiếp trên bản đồ (`Pin-on-Map`), xem danh sách điểm không cần mở modal sửa, xuất/nhập JSON & CSV.
- **Tự chia nhóm & vẽ đường đi:** 2 chế độ chia nhóm (`DBSCAN` & `Corridor`), sắp thứ tự điểm gần nhất (`Nearest Neighbor`), vẽ đường đi thực tế (OSRM) + dự phòng đường thẳng (`Haversine`), ước tính thời gian di chuyển (ETA), mở thẳng Google Maps từng chặng.
- **Tùy chỉnh thứ tự & trải nghiệm Mobile:** Kéo thả đổi thứ tự mượt trên Desktop & Mobile (iOS/Android), đổi tên nhóm, nút **Về vị trí của tôi / điểm xuất phát**, chế độ **Toàn màn hình bản đồ** trên Mobile.
- **Khám phá quán quanh đây & Giờ mở cửa:** Tải POI theo khung bản đồ (ưu tiên `overpass.openstreetmap.fr` + cooldown 3 phút + fallback `photon` / `overpass-api.de` / `overpass.private.coffee`), hiển thị trạng thái Đang mở / Sắp đóng / Đã đóng (read-only), bộ mẫu chuyến đi tỉnh thành (Đà Lạt, Sài Gòn, Phú Quốc…) kèm gợi ý theo vị trí.
- **Guest Mode & Tài khoản:** Dùng thử ngay không cần đăng nhập (tối đa 3 chuyến lưu `localStorage`), tự chuyển toàn bộ chuyến đi sang tài khoản khi đăng ký/đăng nhập; hỗ trợ Email/Mật khẩu & Google OAuth 2.0 (PKCE + `httpOnly` cookie), xoay vòng Refresh Token, đổi mật khẩu, đăng xuất mọi thiết bị; song ngữ VI/EN.
- **Landing Page, Privacy Policy & Brand Polish (`feature/landing-page`):** Landing Page Light-first Teal/Mint-Emerald (văn người thật VI/EN), khối xem thử tương tác 3 thành phố mẫu (**Đà Lạt · Sài Gòn · Phú Quốc**), trang `/privacy` độc lập, code-splitting route (`React.lazy`), typography `Be Vietnam Pro`, SVG favicon, header cố định chống rung khi cuộn, và chuyển hướng người đã đăng nhập (`/` và `/welcome` → `/app`, link `"Giới thiệu"` chỉ hiện với khách).
- **Lịch trình theo ngày & khung giờ (`feature/day-itinerary` — đã merge `main` `2368300`):** Ngày khởi hành tùy chọn (`DepartureDatePicker` dạng lịch tháng chặn ngày quá khứ + nhãn `Hôm nay`), gán nhóm theo Ngày 1..N (luôn hiện `Ngày 1`, xóa ngày trống 1 chạm / xóa ngày có nhóm kèm xác nhận nội tuyến), giờ xuất phát dạng combobox tự nhập + chọn nhanh (strict 24h VI / 12h AM-PM EN, lưu chuẩn `"HH:mm"`), đánh dấu ngày trống + gán nhanh 1 chạm, đối chiếu giờ mở cửa thực tế theo ngày/giờ xuất phát (không đếm thời gian dừng ảo), và tối ưu cache marker chống rung bản đồ khi đổi tab ngày. *(Cần chạy Prisma migration `20261220121500_trip_day_itinerary` khi deploy nếu prod chưa chạy.)*
- **Chia sẻ chuyến đi (`feature/trip-sharing` — đã merge `main` `770539b`):** Bật/tắt link chia sẻ công khai chỉ-đọc `/s/:shareToken` (dữ liệu live `Cache-Control: no-store`, CSPRNG 16 ký tự + thu hồi/đổi link kèm xác nhận nội tuyến), QR SVG thuần client qua `uqr` (an toàn qua `<img>` data URI), sao chép link + Web Share API (nếu trình duyệt hỗ trợ), ẩn tuyệt đối `id`/`userId`/`email`/`spot.visited`, giới hạn `60 req/phút` (`429 SHARE_RATE_LIMITED`), trang xem `SharedTripPage` + `SharedTripMap` lazy-loaded (Desktop split & Mobile tab/bottom sheet, mở Google Maps từng nhóm, VI/EN), và nút **Lưu bản sao** linh hoạt (đã đăng nhập clone vào DB qua `POST /shared/:token/clone`; khách chọn đăng nhập/Google OAuth kèm `pendingClone` hoặc **Lưu tạm trên máy này** khi `< 3` chuyến khách). *(Cần chạy Prisma migration `20261220181500_trip_sharing` khi deploy.)*
- **Highlight chặng đường theo địa điểm (`feature/spot-route-highlight` — sẵn sàng merge):** Chọn 1 điểm trên bản đồ hoặc danh sách chỉ highlight đậm chặng đi tới điểm đó (`Base → 1` hoặc `prev → selected`, dự phòng `0 → 1` khi không có Base) kèm viền trắng nổi trên cùng, giữ đậm điểm chọn (`.map-pin__spot--selected`) + điểm gốc chặng, làm mờ các chặng/nhóm/marker còn lại; tách `legGeometries` từ OSRM `steps=true` & Haversine, đồng bộ cả `MapView` lẫn `SharedTripMap` (kèm chống race `popupclose`, phím `Escape` toàn cục và đồng bộ đóng popup khi Fit All / đổi cụm / đổi ngày).

## 2. Chốt BA — Feature Landing Page (`feature/landing-page`) — ✅ Đã hoàn thành trên nhánh `feature/landing-page`
- **Quyết định BA (`1A, 2A, 3A, 4A`):**
  - `1A`: Khách mới vào `/` thấy Landing Page; bấm Bắt đầu vào `/app`. Người đã đăng nhập vào cả `/` lẫn `/welcome` đều chuyển thẳng sang `/app` (ẩn nút `"Giới thiệu"` khi đã đăng nhập); khách chưa đăng nhập luôn xem được `/welcome`.
  - `2A`: Light-first đồng bộ màu xanh ngọc Teal (`#0d9488`) của app hiện tại.
  - `3A`: Có khối tương tác chọn thử 3 thành phố mẫu (**Đà Lạt · Sài Gòn · Phú Quốc**) kèm nút *"Mở mẫu này trong App →"*.
  - `4A`: Song ngữ **VI / EN** + trang **Quyền riêng tư (`/privacy`)** chuẩn cho Google OAuth Console.
- **Quy tắc ngôn ngữ:** 100% văn người thật (dùng *chia nhóm địa điểm gần nhau*, *vẽ đường đi*, *xếp lịch trong 10 giây*, *kéo thả đổi thứ tự* — không dùng từ kỹ thuật như *gom cụm*, *tối ưu tuyến*).

## 3. Plan Feature (Roadmap ưu tiên)
| Ưu tiên | Feature | Nhánh dự kiến | Mục tiêu chính |
|---|---|---|---|
| **Đã xong (`feature/landing-page`)** | **Landing Page giới thiệu app** *(BA đã chốt)* | `feature/landing-page` | Nhìn 3 giây hiểu app làm gì (Hero 3 thẻ, chọn thử 3 thành phố mẫu, 4 bước, Trước/Sau, FAQ, Privacy Policy `/privacy`, VI/EN, code-splitting). |
| **Đã xong (`feature/trip-sharing`)** | **Chia sẻ chuyến đi (`Trip Sharing`)** | `feature/trip-sharing` | Link công khai live chỉ-đọc `/s/:shareToken`, QR SVG (`uqr`), đổi/thu hồi link, ẩn dữ liệu riêng tư (`id`/`userId`/`email`/`visited`), rate limit 60 req/phút, và Lưu bản sao về tài khoản hoặc Chế độ Khách (`< 3` chuyến). |
| **Đã xong (`feature/day-itinerary`)** | **Lịch trình theo ngày & khung giờ** | `feature/day-itinerary` | Ngày khởi hành (`DepartureDatePicker` chặn ngày quá khứ + nhãn `Hôm nay`), gán nhóm Ngày 1..N (luôn hiện `Ngày 1`, xóa ngày có xác nhận), giờ xuất phát 24h VI / 12h AM-PM EN dạng combobox tự nhập + chọn nhanh, đánh dấu ngày trống + gán nhanh 1 chạm, đối chiếu giờ mở cửa thực tế theo ngày/giờ xuất phát. |
| **Đã xong (`feature/spot-route-highlight`)** | **Highlight chặng đường theo địa điểm đang chọn** | `feature/spot-route-highlight` | Khi chọn 1 địa điểm (trên bản đồ hoặc danh sách), chỉ highlight đậm chặng đi tới điểm đó (`prev → selected`, hoặc `Base → 1`), làm mờ các chặng & nhóm còn lại cùng các marker ngoài chặng; tách `legGeometries` từ OSRM/Haversine và đồng bộ cả `MapView` lẫn `SharedTripMap`. |
| **P2** | **Bộ lọc điểm trong chuyến đi** | `feature/trip-spot-filters` | Lọc theo danh mục (Ăn uống, Cà phê, Tham quan…), Chưa đi / Đã đi, Đang mở cửa. |
| **P2** | **Quên mật khẩu & Xác thực email** | `feature/auth-email-recovery` | Nối bảng `auth_tokens` & `emailVerifiedAt` đã có sẵn với dịch vụ gửi mail (Resend/SMTP). |
| **P3** | **Quản lý thiết bị & tài khoản nâng cao** | `feature/account-sessions` | Xem/thu hồi từng phiên đăng nhập (`refresh_tokens.userAgent`), xóa tài khoản, liên kết/hủy Google thủ công. |
| **P3** | **PWA & Offline Mode** | `feature/pwa-offline` | Cài lên màn hình chính điện thoại, xem lại danh sách & tọa độ khi đi vùng sóng yếu. |
| **P3** | **Ngân sách & Đa phương tiện** | `feature/budget-travel-mode` | Ghi chi phí theo điểm/nhóm; chọn chế độ đi bộ / xe máy / ô tô cho OSRM & ETA. |

## 4. Nợ Bug & Nợ Kỹ thuật / DevOps
| Mức độ | Hạng mục | Chi tiết / Vị trí |
|---|---|---|
| **Medium** | ~~**E2E test phụ thuộc `.env` local**~~ (**Đã xử lý trên `feature/landing-page`**) | `beforeEach` trong `apps/api/test/app.e2e-spec.ts` đã xóa 3 biến `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL`, pass `21/21` cả khi `.env` local có key. |
| **Medium** | **Render chưa tự deploy khi merge `main`** | Kiểm tra Build Filters (`Included Paths`) và GitHub App/Webhook trên Render Dashboard. |
| **Medium** | **Đồng bộ văn phong người thật trong App** | Rà soát `apps/web/src/i18n/locales/vi.json` thay nốt các từ kỹ thuật (*gom cụm*, *tối ưu tuyến*) đồng nhất với Landing Page. |
| **Low (Deferred)** | **Bật `GOONG_API_KEY` trên Render** | Chờ Goong duyệt kích hoạt tài khoản mới (`E218`); backend đã sẵn sàng trong `apps/api/src/geo/geocoding.service.ts`. |
| **Low** | ~~**Code-splitting cho Vite bundle (`755 kB`)**~~ (**Đã xử lý trên `feature/landing-page`**) | `React.lazy` tách `PlannerApp`, `LandingPage`, `PrivacyPage`; CSS Leaflet chuyển vào `PlannerApp.tsx`. |
| **Low (Post-Deploy)** | **Cập nhật Privacy Policy link trên Google Cloud Console** | Trỏ tới `https://travel-route-planner-pink.vercel.app/privacy` sau khi deploy `feature/landing-page` lên production. |
| **Low** | **Thanh cuộn ngang nhỏ dưới chip ngày trên `SharedTripPage` Desktop** | Khi chip có hậu tố ngày dài (`Ngày 1 · CN 20/12`), scrollbar ngang mảnh hiện nhẹ dưới `DayFilterBar`; có thể ẩn thanh cuộn mảnh hoặc cho phép vuốt mượt hơn ở đợt polish sau. |
| **Low** | **GitHub Actions CI & cập nhật `README.md`** | Thêm CI chạy `typecheck / lint / test / build` trên PR; bổ sung tài liệu endpoint/env mới vào `README.md`. |
