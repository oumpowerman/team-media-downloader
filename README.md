# Team Media Downloader

เว็บดาวน์โหลดรูปภาพและวิดีโอไร้ลายน้ำสำหรับทีม รองรับการใช้งานจากนอกบ้านและมือถือ

## ฟีเจอร์หลัก
- **รองรับหลายแพลตฟอร์ม:** TikTok (ไม่มีลายน้ำ + Photo Mode), YouTube (สูงสุด 4K), Facebook, Instagram (Reels/รูป/Carousel), X (Twitter) และเว็บสาธารณะอื่นๆ ที่ `yt-dlp` / `gallery-dl` รองรับ
- **ตัดเลือกหลายช่วงเวลา (Multi-Segment Clipping):** สำหรับคลิปยาว เช่น 30 นาที สามารถเลือกโหลดเฉพาะช่วง `02:00-03:00` และ `15:00-17:00` ได้ในครั้งเดียว แยกเป็นไฟล์ละช่วง + แพ็ก ZIP ให้อัตโนมัติโดยไม่ต้องโหลดทั้งคลิป
- **คิวดาวน์โหลดต่อเนื่อง (Continuous Queue):** วางลิงก์สั่งโหลดติดๆ กันได้ทันที พร้อมแถบ Progress, ปุ่มโหลดรายไฟล์ และปุ่มโหลดรวม ZIP
- **แถบสถานะโควต้าเซิร์ฟเวอร์ (Live Capacity Bar):** แสดงคิวที่กำลังทำงาน, คิวว่าง, พื้นที่ดิสก์ชั่วคราวคงเหลือ (GB), เวลารอลบไฟล์อัตโนมัติ (15 นาที) และสถานะแพลตฟอร์ม
- **ระบบบัญชีทีม & Admin (SQLite):** Login แยกบัญชีสมาชิก, หน้า Admin สำหรับเพิ่ม/ลบ/รีเซ็ตรหัสผ่านสมาชิก และดูประวัติการดาวน์โหลดทั้งทีม
- **ความปลอดภัย:** ตรวจ URL กัน SSRF, Rate Limiting และรองรับการใส่ `PROXY_URL` / `COOKIES_FILE` ใน `.env`

---

## วิธีรันใช้งาน

### 1. รันเทสต์บนเครื่อง Windows ทันที
1. ดับเบิลคลิกไฟล์ `start-windows.bat` (หรือรันใน PowerShell: `.\start-windows.bat`)
2. เปิดเบราว์เซอร์ไปที่ `http://127.0.0.1:8000`
3. ล็อกอินเริ่มต้น:
   - **Username:** `admin`
   - **Password:** `changeme123` *(แนะนำให้เปลี่ยนใน `.env` หรือหน้า Admin)*

### 2. เปิดให้ทีมใช้นอกบ้านฟรีๆ จากคอมตัวเอง (Cloudflare Tunnel)
ติดตั้ง `cloudflared` (`winget install Cloudflare.cloudflared`) แล้วรันคำสั่งนี้ในอีกหน้าต่าง Terminal ขณะที่เว็บเปิดอยู่:
```powershell
cloudflared tunnel --url http://127.0.0.1:8000
```
Cloudflare จะให้ลิงก์ `https://xxxx.trycloudflare.com` มาให้ส่งให้ทีมเปิดใช้จากนอกบ้านหรือมือถือได้ทันที (หรือผูกโดเมนถาวรตามตัวอย่างใน `cloudflared-config.example.yml`)

### 3. ขึ้น VPS ด้วย Docker Compose
```bash
cp .env.example .env
# แก้ไข JWT_SECRET, ADMIN_PASSWORD และ COOKIE_SECURE=true (เมื่อใช้ HTTPS)
nano .env

docker compose up -d --build
```
ถ้าใช้ Cloudflare Tunnel บน VPS ด้วย ให้ใส่ `CLOUDFLARE_TUNNEL_TOKEN=...` ใน `.env` แล้วรัน:
```bash
docker compose --profile tunnel up -d --build
```

---

## การอัปเดตตัวดึงไฟล์ (`yt-dlp` / `gallery-dl`)
หากแพลตฟอร์มอย่าง YouTube หรือ TikTok เปลี่ยนโครงสร้างหน้าเว็บ สามารถอัปเดตตัวดึงได้ง่ายๆ:
- **Windows:** `.\.venv\Scripts\pip.exe install -U yt-dlp gallery-dl`
- **Docker:** `docker compose build --no-cache && docker compose up -d`
