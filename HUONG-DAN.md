# Hướng dẫn dùng watchparty — Windows, macOS, Tailscale

## Vai trò

| Máy | Vai trò | Bắt buộc |
|---|---|---|
| Windows | **host** — phát phim | bản hiện tại chỉ chạy host trên Windows |
| Windows / macOS | **guest** — xem | chỉ cần trình duyệt, không cài gì |

Lý do host phải là Windows: app dùng Windows Graphics Capture để chụp cửa sổ Chrome và loopback hệ thống để lấy tiếng. macOS không cho thu tiếng hệ thống nếu không cài driver ảo (BlackHole), và cách chụp màn hình khác nên chưa đóng gói.

Host trên macOS: xem mục cuối, là đường thử nghiệm.

## 1. Chuẩn bị máy host (Windows)

Cần có:

- Chrome (đã đăng nhập Netflix)
- Node.js (đã cài, kiểm bằng `node -v`)
- Tailscale (nếu xem khác mạng)

Chạy lần đầu:

```powershell
cd C:\Users\vuduc\watchparty
npm install
```

Nếu npm chặn script cài của Electron (npm 11+), chạy thêm:

```powershell
npm install-scripts approve electron
npm rebuild electron
```

Máy này đã cài sẵn, chỉ cần khi dựng máy host mới.

## 2. Mỗi lần phát phim

1. Thoát hẳn Chrome (kiểm Task Manager không còn chrome.exe).
2. Chạy:

```powershell
cd C:\Users\vuduc\watchparty
.\launch.ps1
```

Script mở Chrome với `--disable-gpu` (điều kiện để không bị đen hình), chờ 6 giây, rồi mở host.

3. Trong cửa sổ **watchparty**: chọn cửa sổ `Netflix - Google Chrome` → **Bắt đầu chia sẻ**.
4. Mở Netflix trên cửa sổ Chrome đó, chọn phim, play.
5. Copy link trong khung chia sẻ, gửi người xem.

Link có dạng `http://<ip>:8090/watch/<token>`. Token đổi mỗi lần chạy host.

Nếu host báo **"Chrome đang bật tăng tốc phần cứng"** nghĩa là Chrome chưa được tắt hẳn trước khi chạy script — tắt rồi chạy lại.

## 3. Guest trên Windows

1. Mở link bằng Chrome hoặc Edge.
2. Bấm **Vào xem** (bật tiếng), **Toàn màn hình** nếu muốn.
3. Phím tắt: `f` toàn màn hình, `m` tắt/bật tiếng.

Không cần cài extension, không cần tài khoản Netflix.

## 4. Guest trên macOS (Apple Silicon)

Giống hệt Windows, không cần cài gì thêm:

1. Mở link bằng Chrome (khuyến nghị) hoặc Safari.
2. Chrome sẽ cảnh báo **Not secure** vì link là `http://` — bình thường, bấm tiếp tục.
3. Bấm **Vào xem** để bật tiếng, **Toàn màn hình**.

Lưu ý trên macOS:

- Safari chạy được nhưng đôi khi chậm vào stream hơn Chrome vài giây; Chrome ổn định hơn.
- Nếu tiếng nhỏ: kiểm System Settings → Sound → Output, và Volume Mixer của trình duyệt.
- Apple Silicon giải mã H.264 bằng phần cứng nên CPU thấp, pin ổn.

## 5. Xem khác mạng bằng Tailscale

Tailscale tạo mạng riêng giữa hai máy, không cần mở port, không cần IP công cộng.

### 5.1. Cài trên cả hai máy

- Windows: tải ở `tailscale.com/download/windows`, chạy, đăng nhập.
- macOS: App Store → **Tailscale**, hoặc bản tải từ web, đăng nhập cùng tài khoản.

Dùng **cùng một tài khoản** cho cả hai máy. Gói free đủ dùng (3 user, 100 thiết bị).

### 5.2. Lấy IP

Windows:

```powershell
tailscale ip -4
```

macOS: bấm icon Tailscale trên menu bar, IP hiện dưới tên máy, dạng `100.x.y.z`.

Kiểm tra máy kia thấy nhau:

```powershell
tailscale status
```

### 5.3. Chạy host và lấy link

Sau khi Tailscale đã đăng nhập, **khởi động lại host** (token mới, link mới):

```powershell
.\launch.ps1
```

Link giờ phải là `http://100.x.y.z:8090/watch/<token>`. Nếu vẫn thấy `192.168.x` nghĩa là Tailscale chưa đăng nhập hoặc host chưa khởi động lại.

### 5.4. Kiểm tra từ máy guest

macOS:

```bash
curl http://100.x.y.z:8090/health
```

Trả `{"ok":true,...}` là thông. Không trả gì thì xem mục firewall.

### 5.5. Firewall trên Windows

Lần đầu host lắng nghe cổng 8090, Windows Firewall có thể hỏi. Chọn **Allow** cho Private networks.

Nếu lỡ bấm Cancel, thêm rule bằng PowerShell **quyền Administrator**:

```powershell
New-NetFirewallRule -DisplayName "watchparty 8090" -Direction Inbound -Protocol TCP -LocalPort 8090 -Action Allow -Profile Private
```

### 5.6. Nếu dùng hai tài khoản Tailscale khác nhau

Vào admin console → **Machines** → chọn máy host → **Share** → gửi link share cho tài khoản kia. Mặc định ACL cho phép mọi thiết bị trong cùng tailnet nói chuyện với nhau; share node là cách gọn nhất khi khác tài khoản.

## 6. Lỗi thường gặp

| Triệu chứng | Nguyên nhân | Xử lý |
|---|---|---|
| Guest thấy khung phim đen, giao diện vẫn rõ | Chrome bật tăng tốc phần cứng | thoát hẳn Chrome, chạy `launch.ps1` |
| Link là `192.168.x` dù đã cài Tailscale | Tailscale chưa đăng nhập, hoặc host chưa restart | `tailscale status` → đăng nhập → restart host |
| Guest báo "mất kết nối" | firewall chặn 8090 | thêm rule ở 5.5 |
| Hình đứng, stats 0–1 fps | nguồn không đổi (web tĩnh) hoặc host quá tải | kiểm tra phim có đang play; đóng bớt tab |
| Tiếng vang | loopback thu cả voice chat | gọi thoại bằng điện thoại, hoặc tắt mic |
| Guest thứ hai vào thì người đầu bị đẩy ra | bản hiện tại 1 phòng 1 guest | chỉ chia sẻ cho một người |

## 7. Host trên macOS — thử nghiệm

Không khuyến nghị, nhưng nếu cần:

1. Cài Node 22+, chạy `npm install` trong thư mục dự án.
2. Cấp quyền **Screen Recording** cho Electron: System Settings → Privacy & Security → Screen Recording.
3. Tiếng: macOS không cho thu âm thanh hệ thống. Cài **BlackHole 2ch**, tạo Multi-Output Device (loa + BlackHole), đặt làm output mặc định, rồi sửa `audio: 'loopback'` thành chọn thiết bị BlackHole — phần này chưa có trong code, cần thêm.
4. DRM: chưa kiểm chứng Netflix trên macOS có bị đen khung hình hay không.

Tóm lại: dùng Windows làm host, macOS làm guest. Đó là cấu hình đã test và đang chạy.
