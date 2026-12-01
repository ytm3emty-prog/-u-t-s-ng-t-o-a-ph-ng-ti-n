# CreatorVault ABM

**Demo và mô phỏng tác nhân về thế chấp tài nguyên sáng tạo trong dự án game/phim chưa hoàn thiện.** Studio dùng nhạc nền, bối cảnh, thiết kế nhân vật hoặc cốt truyện đã tạo để vay vốn; trả nợ đến hạn thì giữ quyền, không trả thì nhà đầu tư nhận gói quyền đã cam kết và có thể bán lại.

Thư mục dự án: `C:\Users\ADMIN\Downloads\project\CreatorVault-ABM`.

Báo cáo cơ sở phiên bản 1.1: [bản HTML để đọc và in](reports/Bao_cao_CreatorVault.html), [bản Markdown](reports/Bao_cao_CreatorVault.md) và [bài tổng hợp bốn phần](reports/Bai_tong_hop_CreatorVault.html). Các báo cáo cơ sở mô tả 25 tham số trước khi thêm tái cơ cấu; dữ liệu minh họa ở `reports/report-data.json` và mã băm nguồn trong đó ghi nhận phiên bản cũ, không phải mã hiện tại.

**Bản 1.2 bổ sung lý thuyết trò chơi và cân bằng Nash:** nhà đầu tư đề nghị giữ nguyên hoặc giảm nghĩa vụ, studio quan sát rồi trả hoặc giao tài nguyên. Solver dựng ma trận tối đa 2 × 4, liệt kê Nash thuần và SPE thuần, chọn một SPE bằng suy luận ngược. Xem [bài giải thích đầy đủ và kết quả mới](reports/Ly_thuyet_tro_choi_CreatorVault.html) hoặc [tài liệu thao tác](docs/GAME_THEORY.md). Đây là game con thông tin đầy đủ tại đáo hạn, không phải cân bằng của toàn bộ ABM.

**Bản 1.1 bổ sung hướng nghiên cứu gia hạn có điều kiện:** studio thiếu tiền tại đáo hạn nhưng đạt tiến độ tối thiểu có thể được gia hạn một lần, giữ nguyên tổng nợ và tài nguyên bảo đảm. Giao diện mở mặc định với **20 nhà đầu tư, vốn cơ sở 280/người**, gia hạn 6 tháng, cấp vốn đến hết tháng 120 và quan sát đến tháng 162. Tài liệu về quy tắc gia hạn: [docs/EXTENSIONS.md](docs/EXTENSIONS.md).

Các cơ chế đã triển khai gồm **gia hạn có điều kiện** và **tái cơ cấu theo game con Nash/SPE**. Danh tiếng/vay lặp lại, giải ngân theo tiến độ, tương thích tài nguyên và sổ blockchain dùng chung chưa được thêm vào mã.

## Chạy ngay trên máy này

Máy đã có Node.js. Không cần `npm install`, Python, ví tiền hoặc kết nối Internet để chạy demo.

1. Mở `start-demo.cmd` trong thư mục dự án, hoặc mở PowerShell và chạy:

   ```powershell
   cd C:\Users\ADMIN\Downloads\project\CreatorVault-ABM
   node server.mjs
   ```

2. Mở trình duyệt: **http://127.0.0.1:4317**.
3. Nhấn **+12 tháng**, **Tự chạy** hoặc **Chạy hết**. Đổi tham số rồi nhấn **Áp dụng và đặt lại** để bắt đầu lượt khác.
4. Nhấn `Ctrl+C` trong cửa sổ server để dừng. Nếu cổng bận, đặt `$env:PORT=4318` trước khi chạy và mở cổng tương ứng.

Yêu cầu khi chép sang máy khác: Node.js 20 trở lên và trình duyệt hiện đại. Server chỉ lắng nghe trên máy cục bộ; một server có một trạng thái dùng chung giữa các tab.

## Những gì có trong demo

- Tác nhân tồn tại qua nhiều tháng: studio, nhà đầu tư và người mua tài nguyên, mỗi bên có đặc điểm và tiền mặt riêng.
- Mạng hai phía phân tán hoặc tập trung; nhà đầu tư cạnh tranh phân bổ vốn hữu hạn cho các lứa studio.
- Vòng đời hợp đồng: cấp vốn → phát triển → đáo hạn → trả nợ hoặc chuyển quyền → bán tài nguyên thực nhận tiền.
- Quyết định tại đáo hạn dựa trên tiền mặt `C`, tổng nợ `D` và lợi ích giữ tài nguyên `V`.
- Gia hạn một lần với ngưỡng tiến độ; theo dõi hạn gốc, hạn hiện tại, trạng thái chờ và kết quả trả/vỡ nợ sau gia hạn.
- Mốc dừng tiếp nhận/cấp vốn mới và giai đoạn theo dõi tất toán; chỉ tiêu chờ vốn, hoàn thành và dòng tiền chiết khấu.
- Thị trường mua lại có ngân sách, sở thích, chào giá giảm theo tuổi tồn kho và cú sốc thanh khoản.
- Biểu đồ theo tháng, đồ thị tương tác, bảng hợp đồng/tài nguyên/tác nhân, nhật ký và xuất CSV/JSON.
- Hai bộ kết quả riêng: bộ gia hạn mới **30 seed × 6 kịch bản = 180 lượt**, và bộ gốc 180 lượt; chọn bộ trong giao diện.
- Trò chơi tái cơ cấu có ma trận, Nash thuần, SPE thuần và kiểm tra lợi ích lệch chiến lược; thêm bộ **30 seed × 4 kịch bản = 120 lượt** với 20 nhà đầu tư, lưu riêng ở `results/game-theory/`.

Giao diện có năm mục: **Tổng quan**, **Hợp đồng**, **Mạng lưới**, **Chiến lược** và **So sánh**. Màn hình Tổng quan hiển thị bốn chỉ số chính; mở **Phân tích chi tiết** để xem thêm chỉ số và biểu đồ. Tab Chiến lược có ví dụ chỉnh được và chi tiết game ở từng khoản đã xử lý. Các tham số được nhóm trong Thiết lập; thay đổi chỉ có hiệu lực sau khi áp dụng. Phần **Về mô hình** chứa quy tắc, giả định và phạm vi; dữ liệu JSON nằm trong **Dữ liệu gốc** khi mở một bản ghi.

Để chạy cơ chế mới, chọn preset **Tái cơ cấu chiến lược**, nhấn **Áp dụng và đặt lại** rồi chạy đến đáo hạn hoặc **Chạy hết**. Mặc định và mọi preset cũ giữ `settlementMode: 'myopic'`; preset mới bật `nash`. Hai tham số mới là `settlementMode` và `restructuringDiscount`, nâng số trường cấu hình lên 27. Giảm 20% nghĩa vụ 130 tạo đề nghị 104; chỉ khi được chấp nhận mới ghi phần giảm 26, không tạo tiền mới. Công cụ ví dụ trong tab Chiến lược không đặt lại hoặc chạy thời gian của ABM.

Các kịch bản cộng đồng gồm **20 nhà đầu tư · vốn 280/người**, **40 nhà đầu tư · vốn 140/người** và **20 nhà đầu tư · không gia hạn**. Cấu hình 8 nhà đầu tư với vốn cơ sở 700/người vẫn được giữ để đối chiếu. Ba cách phân bổ 8 × 700, 20 × 280 và 40 × 140 đều có tổng vốn **cơ sở** 5.600; vốn thực tế của từng nhà đầu tư còn dao động ±15% theo seed, nên tổng vốn thực tế giữa các cấu hình chưa được chuẩn hóa bằng nhau.

Mục **Tác nhân và mạng lưới** cho phép nhập tối đa 100 nhà đầu tư và 100 liên kết/studio; số liên kết không được vượt số nhà đầu tư. Số nhà đầu tư được giữ cố định trong mỗi lượt chạy, chưa có cơ chế nhà đầu tư mới gia nhập theo thời gian. Một nhà đầu tư có thể tài trợ nhiều studio nếu đủ tiền.

Mặc định giao diện được đặt ở `DEMO_CONFIG` trong `server.mjs`. Mặc định mô hình lõi `DEFAULT_CONFIG` vẫn là 8 nhà đầu tư, vốn cơ sở 700/người để tái lập thí nghiệm cũ. Hai bộ lịch sử **Gia hạn** và **Bộ gốc** dùng 8 nhà đầu tư; bộ **Tái cơ cấu · Nash** dùng 20 người. Dữ liệu đã lưu không tự thay đổi theo cấu hình đang chạy trên giao diện.

## Chạy kiểm thử và thí nghiệm

```powershell
node --test
node experiments/extensions.mjs --seeds 30 --start-seed 42 --out results/extensions
node experiments/game-theory.mjs --seeds 30 --start-seed 42 --out results/game-theory
```

Bộ gia hạn đã lưu so sánh không gia hạn, 3 tháng và 6 tháng trong từng mức vốn cơ sở 700 hoặc 300, với 8 nhà đầu tư ở mọi kịch bản. Mọi kịch bản cùng dừng nhận studio/cấp vốn sau tháng 120, cùng quan sát đến tháng 162 và giữ nguyên tổng nợ 1,30 lần. Bộ chạy từ chối kết quả nếu còn khoản mở hoặc lệch kế toán. Lệnh này tái lập thiết kế 8 nhà đầu tư, không chạy lại mặc định giao diện 20 nhà đầu tư. `completedAfterExtension` chỉ là thời điểm hoàn thành, không phải số dự án được cứu theo nghĩa nhân quả. Dòng tiền chiết khấu khác lợi nhuận kế toán; xem diễn giải trong `docs/EXTENSIONS.md`.

Để chạy lại bộ thí nghiệm gốc:

```powershell
node experiments/batch.mjs --seeds 30 --start-seed 42 --months 120 --out results
```

Các lệnh tương đương: `npm start`, `npm test`, `npm run simulate` (bộ gia hạn), `npm run simulate:legacy` (bộ gốc). Có thể dùng `npm.cmd` thay cho `npm` nếu PowerShell chặn script `.ps1`.

`npm run simulate:game-theory` chạy bộ tái cơ cấu: cơ sở so với giảm nghĩa vụ 10%, 20%, 30%, cùng 20 nhà đầu tư × vốn cơ sở 280 và điều kiện gia hạn 6 tháng. Bộ 120 lượt đã lưu có 17.665 game con với SPE được chứng nhận, mọi khoản đã xử lý và kế toán 0 cent. Với giảm 20%, số dự án hoàn thành tăng bình quân 2,500 so với cơ sở, khoảng 95% xấp xỉ [+1,595; +3,405]; DCF cải thiện 337,45 nhưng vẫn âm. Không suy ra 20% tối ưu hoặc áp dụng ngoài mô hình.

Các kịch bản gốc: thị trường không sốc; thị trường có sốc; đối chứng thu hồi cố định có sốc; mạng hub có sốc; hệ số tổng trả 1,10 và 1,50 có sốc. Mỗi cặp dùng cùng seed. Khoảng 95% trong kết quả dùng xấp xỉ chuẩn trên sai số chuẩn, chưa phản ánh sai lệch giả định mô hình.

Kết quả bộ gốc **không chứng minh một chuỗi vỡ nợ dây chuyền**: tác động cú sốc lên tỷ lệ cấp vốn cuối kỳ gần bằng 0, dù giá bán và lợi nhuận thu hồi giảm. Đối chứng `fixedRecovery=80` khác mức giá thu hồi của thị trường, nên không thể đọc đó như thí nghiệm chỉ thay riêng tính thanh khoản. Xem số đo và khoảng bất định trong [docs/RESULTS.md](docs/RESULTS.md). Không so trực tiếp mức kết quả bộ gốc 120 tháng với bộ gia hạn 162 tháng để suy ra tác động chính sách.

## Cấu trúc mã

```text
CreatorVault-ABM/
  start-demo.cmd           Mở server trên Windows
  server.mjs               HTTP API và phục vụ giao diện, không thư viện ngoài
  public/                  Giao diện demo, biểu đồ SVG và mạng tương tác
  src/model.mjs            Tác nhân, quy tắc, thị trường, dữ liệu, kế toán
  src/game-theory.mjs      Ma trận, Nash thuần, SPE thuần và suy luận ngược
  src/rng.mjs              Sinh số ngẫu nhiên theo khóa để so sánh ghép cặp
  experiments/batch.mjs    Chạy nhiều seed, tổng hợp và so sánh theo cặp
  experiments/extensions.mjs  So sánh gia hạn với thời gian tất toán đầy đủ
  experiments/game-theory.mjs  So sánh cơ sở và tái cơ cấu theo game con
  test/                    Kiểm thử core, thống kê và HTTP
  results/
    game-theory/          120 lượt tái cơ cấu, 20 nhà đầu tư và chênh lệch ghép cặp
    extensions/           Số liệu mới về gia hạn: JSON, raw, summary, paired-effects, trajectory
    results.json           Thiết kế, cấu hình hiệu lực, kết quả từng seed và tổng hợp
    raw.csv                Một dòng cho mỗi lượt chạy
    summary.csv            Trung bình, độ lệch chuẩn, SE và khoảng 95% xấp xỉ
    paired-effects.csv     Chênh lệch treatment − reference theo cùng seed
    trajectory.csv        Một đường mẫu (seed đầu tiên) cho mỗi kịch bản
  docs/MODEL.md            Mô hình, tham số, giả định và giới hạn
  docs/EXTENSIONS.md       Quy tắc gia hạn, thiết kế quan sát và kết quả mới
  docs/SOURCES.md          Nguồn tham khảo và ánh xạ sang thiết kế
  docs/RESULTS.md          Cách đọc kết quả thực sự đã chạy
  docs/DEMO.md             Kịch bản thao tác demo ngắn
```

## Phạm vi học thuật và blockchain

Phương pháp ABM tham khảo bài Santa Fe Institute và cách tổ chức tác nhân/dữ liệu/mạng trong MesaBasic. **Runtime hiện tại là bản triển khai JavaScript riêng, không phải thư viện Mesa/Python.** Python không có trong PATH tại lúc xây dự án; không có tuyên bố đã chạy lại mã MesaBasic. Nguồn và liên kết cụ thể ở [docs/SOURCES.md](docs/SOURCES.md).

Chế độ cơ sở dùng phản ứng tối ưu một phía với `V` cho trước. Chế độ tái cơ cấu giải game con tuần tự giữa nhà đầu tư và studio, chứng nhận một SPE thuần dựa trên dự báo thu hồi chung. Dự báo không phải tiền thực và có thể khác giá bán sau khi cạnh tranh trên thị trường. Đấu giá vẫn là heuristic; không suy ra SPE toàn hệ thống, ESS hoặc cân bằng đấu giá từ việc mô phỏng hội tụ.

Hợp đồng và chuyển quyền trong demo là **trạng thái mô phỏng ngoại chuỗi**. Chưa có smart contract, giao dịch blockchain, xác minh tác giả hoặc thực thi pháp lý. Các công việc đó nằm ngoài phạm vi demo hiện tại. Thông tin tác giả gốc không bị thay khi chủ quyền mô phỏng đổi.

Đã chuẩn bị cấu trúc mã để đưa lên GitHub, nhưng không tạo kho từ xa hay lịch sử commit thay cho các thành viên. Không có slide thuyết trình trong dự án này.
