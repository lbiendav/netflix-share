# watchparty

Xem Netflix chung hai người, tự host, không dịch vụ ngoài, không phí.
Host phát cửa sổ Chrome (kèm tiếng hệ thống) bằng WebRTC; người xem mở một link bằng trình duyệt.

## Kiến trúc

```
Chrome (Netflix)  ──WGC──►  Electron host  ──WebRTC──►  Chrome/Edge/Safari (guest)
                                   │
                              WS signaling 127.0.0.1:8090
```

- Capture: Windows Graphics Capture trong Electron, không qua `getDisplayMedia` của trình duyệt, nên không bị black frame vì DRM.
- Tiếng: loopback toàn hệ thống (Windows). Tắt tiếng app khác nếu không muốn người xem nghe lẫn.
- Signaling: WebSocket nội bộ, chạy cùng app host.
- Kết nối: host candidate trực tiếp — cùng LAN, hoặc cùng tailnet qua Tailscale. Không cần STUN/TURN, không cần VPS.

## Cài

```
cd C:\Users\vuduc\watchparty
npm install
```

## Chạy

```
npm start
```

1. Chọn cửa sổ **Netflix - Google Chrome** trong danh sách.
2. **Bắt đầu chia sẻ**.
3. Copy link, gửi người xem.
4. Người xem mở link, bấm **Vào xem**, bấm **Bật tiếng**.

Chạy nhanh, tự chọn cửa sổ theo từ khoá và in link ra console:

```
npm start -- --auto=Netflix
```

## Người xem ở ngoài LAN

Cài Tailscale trên cả hai máy, đăng nhập cùng tailnet. Link host in ra đã dùng IP Tailscale (`http://100.x.y.z:8090/watch/<token>`), mở là vào.

Link là capability: ai có link thì xem được. Không chia sẻ ra ngoài.

## Chất lượng

| Thông số | Giá trị |
|---|---|
| Video | tới 1920×1080, 30 fps, H.264/VP8 tùy máy |
| Bitrate | trần 12 Mbps, tự giảm theo đường truyền |
| Tiếng | Opus, loopback hệ thống |
| Độ trễ | 150–400 ms cùng LAN, 200–600 ms qua Tailscale |

Mặc định cửa sổ Chrome phải còn hiển thị — Windows Graphics Capture không chụp cửa sổ đã minimize. Kéo nó sang màn phụ hoặc để phía sau cửa sổ khác, đừng minimize.

## Sự cố

| Triệu chứng | Nguyên nhân | Xử lý |
|---|---|---|
| Người xem thấy màn hình đen | chọn nhầm cửa sổ, hoặc cửa sổ đang minimize | chọn lại đúng cửa sổ Chrome, bỏ minimize |
| Không có tiếng | loopback bị tắt trong Windows, hoặc đang mute tab | kiểm Volume Mixer, bỏ mute tab Netflix |
| Hình giật, vỡ | bitrate vượt đường truyền | thêm `--bitrate=6000000`, hoặc hạ còn 720p |
| Không kết nối được | khác mạng, chưa bật Tailscale | bật Tailscale cả hai, dùng link host in ra |
| Port 8090 bận | app khác giữ cổng | `PORT=8091 npm start` |

## Trạng thái kiểm thử (máy này, 25/11/2026)

Đã chạy thật, không phải lý thuyết:

- Relay + signaling: hai client WS, offer/answer/ICE qua lại đúng.
- Capture cửa sổ Chrome bằng WGC, đóng gói WebRTC: guest nhận **1422×1008 @ 17 fps**, hình đúng nội dung cửa sổ (đã chụp lại ảnh guest để đối chiếu).
- Trang guest chạy trong Chromium, tự bắt luồng, nút bật tiếng hoạt động.
- Sửa được lỗi cửa sổ Electron không render khi bị cửa sổ khác che kín (tạo `show: false`, show ở `ready-to-show`).

Chưa xác nhận trên máy này:

- Chất lượng khi tắt tăng tốc phần cứng: Netflix có thể tụt 720p, CPU tăng. Chưa đo bitrate thực tế khi phát liên tục.
- Tiếng: track loopback có trong stream, chưa nghe thử bằng tai.

Đã xác nhận nguyên nhân màn hình đen (25/11, máy khác xem qua Mac):

- Bật tăng tốc phần cứng → guest thấy giao diện Netflix, phụ đề, thanh tiến trình, nhưng khung phim đen; stats 1 fps, 193 kbps.
- Tắt tăng tốc (`--disable-gpu`) → guest nhận đúng khung hình 1920×1008, màu đầy đủ, chụp lại ảnh làm bằng chứng.

Đã thêm và test (25/11):

- Host đọc command line của Chrome, báo "chrome hardware acceleration: on/off"; UI hiện cảnh báo khi Chrome còn bật tăng tốc.
- Guest dò khung đen bằng canvas mỗi 3 giây: nguồn đen 3 mẫu liên tiếp → hiện banner giải thích nguyên nhân; nguồn có hình → banner tự tắt. Test hai chiều: stream đen 64×36 → ALERT true, stream xanh → CLEARED false.

## Nếu vùng video đen

Triệu chứng: guest thấy đầy đủ giao diện trình duyệt, phụ đề, nút điều khiển Netflix, thanh tiến trình chạy, **nhưng riêng khung phim đen**. Stats thường tụt còn 1–3 fps và bitrate rất thấp vì không có frame mới.

Nguyên nhân: Chrome đẩy video DRM sang overlay phần cứng. WGC chụp cửa sổ nhưng overlay không nằm trong surface đó, nên ra đen. Giao diện vẫn chụp được vì nó ở lớp thường.

Xử lý, theo thứ tự:

1. Tắt tăng tốc phần cứng của Chrome. Nhanh: đóng hẳn Chrome rồi chạy `.\launch.ps1` — script mở Chrome với `--disable-gpu` và bật host. Bền: `chrome://settings/system` → tắt *Use graphics acceleration when available* → Relaunch.
   Đánh đổi: Netflix có thể tụt còn 720p, bù lại capture được frame.
2. Vẫn đen thì thêm `--disable-gpu-compositing` vào dòng lệnh Chrome.
3. Đường chắc ăn khi cả hai không ăn: HDMI splitter có strip HDCP → capture card USB → cho host bắt cửa sổ capture card thay vì cửa sổ Chrome.

## Tiếng bị vang

Nguyên nhân: host thu **loopback toàn hệ thống**. Nếu trên máy host đang mở Discord/Zalo/Messenger với người xem, giọng người xem từ loa được thu vào stream rồi bắn ngược lại — trễ vài trăm ms nên thành vang. Tai nghe không cứu được, loopback bắt ở tầng mix kỹ thuật số.

Cách xử lý:

- Gọi thoại bằng điện thoại, hoặc tắt mic trong lúc xem.
- Hoặc để cuộc gọi ở máy khác, chỉ máy host phát phim.
- Hoặc mute tab Netflix ở máy host, guest nghe tiếng từ stream.


## Ghi chú

- Máy 8 GB RAM: đóng bớt tab Chrome trước khi chạy. Renderer Electron có thể chậm khởi động vài giây khi RAM còn dưới 500 MB — không phải treo, chờ là lên.
- Không dùng OBS, không cần cài codec, không encode hai lần: Electron lấy frame đã decode từ compositor và đóng gói thẳng vào WebRTC.
- Không ghi hình, không upload lên đâu cả. Luồng P2P giữa hai máy.
- `--auto` khớp tên cửa sổ theo regex, không phân biệt hoa thường. `--list-windows` in ra danh sách cửa sổ và id để chọn chính xác.
- Đổi cổng: `PORT=9000 npm start`.
