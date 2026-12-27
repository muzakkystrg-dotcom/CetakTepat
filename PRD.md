# Product Requirements Document (PRD) — CetakTepat

**Kompetisi:** Tech League 2026 — GDG on Campus IPB University (Cabang Software Development)  
**Tema:** *"Agentic Era: Human-AI Collaboration in the Digital Economy"*  
**Versi:** 1.0 (MVP Terkunci untuk Tahap Preliminary)  
**Tanggal:** 27 Desember 2026  
**Target Kode Beku (Code Freeze):** 6 Januari 2027, 23.59 WIB *(11 hari kalender)*  
**Masa Aktif Live Deployment:** Minimal hingga 19 Januari 2027, 23.59 WIB *(tanpa login)*

---

## 1. Ringkasan Produk & Tujuan

### 1.1 Masalah yang Diselesaikan
Operator usaha fotokopi, print, dan jilid sekitar kampus melayani puluhan hingga ratusan file PDF mahasiswa setiap hari (terutama saat puncak tugas akhir dan sidang skripsi) dengan proses serba manual:
1. **Halaman warna nyempil:** File yang dikira hitam-putih ternyata memuat halaman berisi teks tautan (*hyperlink*) biru atau logo kecil, sehingga tagihan melonjak atau operator harus mencatat rentang halaman secara manual.
2. **Ukuran kertas campur A4 dan F4/Folio (215 × 330 mm):** Lampiran tabel F4 di dalam dokumen A4 sering terpotong (*cropped*) karena baru ketahuan setelah puluhan lembar tercetak.
3. **Margin kiri terlalu sempit (< 15 mm):** Tulisan di sisi kiri tertelan lem/lakban saat dijilid, memaksa cetak ulang yang merugikan kertas dan tinta.
4. **Antrean & *rush order* berbasis *feeling*:** Order kilat (*"Bang, sidang 45 menit lagi!"*) sering langsung disela tanpa tahu dampaknya ke antrean printer BW, printer warna, dan meja jilid, menyebabkan pesanan mahasiswa lain molor (penjadwalan FCFS mentah di percetakan terbukti memicu keterlambatan hingga 48% [4]).

### 1.2 Target Pengguna & Persona Utama
- **Pengguna Utama:** Operator / pemilik usaha fotokopi, print, dan jilid skala mikro-kecil sekitar kampus (1–2 PC kasir, Printer BW cepat, Printer Warna, dan Meja Jilid).
- **Penerima Manfaat Sekunder:** Mahasiswa (mendapat rincian harga transparan, opsi hemat konversi halaman link biru ke BW, estimasi jam ambil akurat, dan bebas salah potong jilid).

### 1.3 Momen "Aha!" Utama (*Core Value Moment*)
Saat pertama kali membuka CetakTepat (tanpa login), operator atau juri memilih salah satu dari **3 skenario demo 1-klik** atau **mengunggah PDF mereka sendiri**, lalu dalam hitungan detik melihat **Agen AI membedah file PDF secara nyata, memecah antrean ke 3 mesin, dan BERHENTI di Kartu Persetujuan (*Stop-Before-Print*)** sambil menampilkan risiko (halaman warna nyempil + opsi hemat, garis merah margin jilid, campur F4/A4, atau konflik deadline order kilat) sebelum satu lembar kertas pun dicetak.

### 1.4 Goals, Non-Goals, dan Anti-Goals
- **Goals (Wajib Tercapai):**
  1. Inspeksi file PDF **nyata** (bukan data *mock*) untuk ukuran kertas A4/F4, klasifikasi halaman BW vs warna penuh vs warna tipis (link biru), dan margin kiri < 15 mm.
  2. Memenuhi 4 syarat wajib guidebook: *Beyond Text Generation*, *Tool Calling*, *Task Decomposition* (pecah ke 3 mesin), dan *Human-in-the-Loop (HITL)* (*Stop-Before-Print*).
  3. Stabil 100% saat diuji mandiri oleh juri dan saat *live demo* 10 menit di Final (tidak bergantung pada API pihak ketiga yang rawan mati).
  4. Semua data sampel 100% **sintetis/fiktif** (patuh aturan privasi halaman 13 guidebook).
- **Non-Goals (Tidak Dibangun di MVP 11 Hari):**
  - Portal login/registrasi mahasiswa terpisah dan *payment gateway* uang nyata (QRIS/Midtrans).
  - Koneksi driver printer fisik langsung (CUPS/Windows Spooler) atau integrasi WhatsApp Business API berbayar (diganti **Tiket Kerja PDF per mesin** siap unduh & **Webhook Simulasi WA**).
  - Deteksi gambar buram DPI < 150 *(opsional/bonus bila waktu tersisa, tidak menghambat rilis)*.
- **Anti-Goals (Hal yang Dianggap Gagal Meski Aplikasi Jalan):**
  - Membiarkan LLM menebak jumlah halaman, warna, margin, atau total harga (wajib deterministik).
  - Langsung mengubah stok atau memasukkan job ke mesin tanpa melewati gerbang persetujuan manusia.
  - Halaman utama terhalang layar login atau butuh setup API key untuk sekadar *smoke test*.

---

## 2. Keputusan Arsitektur & Pendekatan Teknis

### 2.1 Pendekatan yang Dipilih vs Alternatif
| Aspek | Pilihan Terkunci | Alternatif yang Ditinggalkan | Alasan |
| :--- | :--- | :--- | :--- |
| **Stack Aplikasi** | **Full TypeScript — Next.js (App Router) + React + Tailwind + `pdfjs-dist` + `pdf-lib`** | Next.js + Python FastAPI (`PyMuPDF`) | 1 repo, 1 bahasa untuk 4 orang, minim biaya koordinasi & tidak perlu urus 2 layanan/CORS dalam 11 hari. `pdfjs-dist` memungkinkan inspeksi + render pratinjau halaman + garis merah margin langsung di browser/server dengan latensi minimal. |
| **Otak Agen AI** | **Deterministic Tool & State-Machine Core + Layer Gemini API (`google-genai`) Opsional/Live** | Full LLM-driven tanpa fallback | Tahap 1 bangun seluruh 7 tool & orkestrator deterministik agar bebas halusinasi dan 100% teruji. Tahap 2 pasang Gemini API *native function calling* untuk parsing catatan bebas pelanggan, memilih urutan tool, dan merangkum rekomendasi—dengan *auto-fallback* ke mesin deterministik jika API lambat/limit saat demo. |
| **Cakupan UI** | **Fokus Dashboard Operator (1 layar utama) + Drawer Preview Pesan WA Mahasiswa** | 2 portal terpisah (Mahasiswa + Operator) | Menghemat ~40% waktu UI dan memastikan juri langsung melihat inti kolaborasi manusia-AI dalam 5 detik pertama. |
| **Database** | **SQLite via Drizzle ORM + `@libsql/client`** *(catatan deploy di bawah)* | PostgreSQL cloud penuh (Supabase) | Nol konfigurasi saat pengembangan lokal (`file:./data/cetaktepat.db`). |

> **Catatan Kritis Deployment SQLite + Next.js (Wajib Diputuskan Sebelum Deploy):**  
> Filesystem Vercel bersifat *ephemeral/read-only*, sehingga file SQLite lokal tidak akan persisten di Vercel. Dengan memakai **`@libsql/client` + Drizzle ORM**, kode SQLite yang sama persis mendukung 2 opsi deploy tanpa ubah kode:
> 1. **Deploy ke Railway / Render / VPS (Container Node + Persistent Volume):** memakai file SQLite lokal langsung (`DATABASE_URL=file:./data/cetaktepat.db`).
> 2. **Deploy 1-klik ke Vercel:** cukup arahkan `DATABASE_URL` ke **Turso** (SQLite cloud gratis) saat produksi, sementara pengembangan lokal tetap memakai file SQLite biasa.

---

## 3. Spesifikasi 7 Fitur Inti MVP

### F1. Inspeksi Pra-Cetak PDF Nyata (`inspect_pdf_document`)
- **Input:** File PDF unggahan bebas (maks. 25 MB, hingga 150 halaman) atau 1 dari 3 PDF sampel sintetis.
- **Mekanisme Deterministik (`pdfjs-dist`):**
  1. **Deteksi Ukuran Kertas per Halaman:** Baca dimensi *MediaBox* (dalam mm, toleransi ±3 mm):
     - `A4` (210 × 297 mm)
     - `F4 / Folio` (215 × 330 mm atau 216 × 330 mm)
     - `Letter` (216 × 279 mm) / `Lainnya`
     - Tandai risiko **KRITIS** jika terdapat lebih dari 1 ukuran kertas dalam satu file (mis. A4 campur F4).
  2. **Deteksi Warna vs Warna Tipis (Link Biru / Logo Kecil):** Render tiap halaman pada skala ringan (`scale: 0.35–0.5`) ke *offscreen canvas* untuk menghitung persentase piksel berwarna (saturasi/selisih kanal RGB > ambang batas):
     - `BW`: rasio piksel berwarna < 0,1%
     - `ACCIDENTAL_COLOR` *(warna nyempil / link biru)*: rasio piksel berwarna 0,1% – 3,5% (umumnya teks hyperlink biru, header tipis, atau garis tabel)
     - `FULL_COLOR`: rasio piksel berwarna > 3,5% (grafik, foto, diagram, peta)
  3. **Deteksi Margin Kiri Jilid (< 15 mm):** Ekstrak *text content items* dan *transform matrix* tiap halaman untuk menemukan koordinat X paling kiri (`minX_mm`). Jika jenis layanan memakai jilid (`lakban`, `softcover`, `hardcover`) dan `minX_mm < 15 mm`, tandai risiko **KRITIS** beserta daftar nomor halaman bermasalah.
  4. **Pratinjau Visual Halaman:** Tampilkan *thumbnail* halaman bermasalah lengkap dengan *overlay* **garis batas merah putus-putus di jarak 15 mm dari tepi kiri** dan badge kategori (`Warna Penuh`, `Link Biru`, `F4/Folio`, `Margin < 15mm`).
- **Kriteria Terima:** Mengunggah PDF apa pun menampilkan hasil inspeksi akurat (jumlah hal., daftar hal. warna/link biru, ukuran kertas, dan halaman margin sempit) dalam **< 5 detik** untuk dokumen ≤ 50 halaman.

### F2. Kalkulasi Tarif Transparan & Opsi Hemat (`calculate_print_quote`)
- Membaca tabel tarif dari DB (`pricing_rules`): default BW A4 Rp300/lbr, BW F4 Rp350/lbr, Warna A4 Rp1.500/lbr, Warna F4 Rp1.750/lbr, Jilid Lakban Rp4.000, Soft Cover Rp12.000, Hard Cover Rp35.000, biaya kilat +Rp5.000.
- Menghasilkan 2 angka berdampingan:
  1. **Estimasi Standar** (semua halaman berwarna dicetak di Printer Warna).
  2. **Estimasi Opsi Hemat** (halaman `ACCIDENTAL_COLOR` / link biru dikonversi ke Printer BW) + nominal penghematan dalam Rupiah (contoh: *"Hemat Rp14.400 dengan mengubah 12 halaman link biru ke BW"*).
- Perubahan *toggle* operator di kartu HITL langsung memperbarui total harga dan rentang halaman mesin secara instan.

### F3. Pemecahan Tugas Multi-Mesin & Cek Stok (`split_job_to_machines` & `check_consumable_stock`)
- Memecah 1 pesanan secara otomatis menjadi maksimal 3 *sub-job* berurutan:
  1. **Printer BW Cepat** (kecepatan acuan: 40 hal./menit) → menerima rentang halaman BW (terkompresi rapi, mis. `1-13, 16-40`).
  2. **Printer Warna** (kecepatan acuan: 8 hal./menit) → menerima rentang halaman warna penuh (`14-15`).
  3. **Meja Jilid & Finishing** (durasi acuan: Lakban 4 mnt, Soft Cover 12 mnt, Hard Cover 25 mnt) → hanya bisa mulai setelah *sub-job* Printer BW & Printer Warna selesai (`dependency-aware`).
- Memeriksa stok bahan di tabel `inventory_items` (Kertas A4, Kertas F4, Cover Biru/Merah/Hijau/Kuning). Jika stok tidak cukup, otomatis muncul peringatan **KRITIS** di kartu HITL.

### F4. Simulasi Konflik Order Kilat (`simulate_rush_impact`)
- Saat order bertipe **Kilat (Rush)** masuk atau target deadline mepet, scheduler menghitung dua jadwal:
  1. **Jadwal Reguler (Tanpa Sela):** estimasi jam selesai jika masuk antrean normal.
  2. **Jadwal Sela (Prioritas Kilat):** memindahkan order kilat ke depan antrean masing-masing mesin, lalu menghitung ulang waktu selesai semua order existing.
- Jika ada order existing yang waktu selesainya melewati `deadline_at`, sistem melaporkan daftar spesifik order terdampak (contoh: *"Order #CT-014 a.n. Budi Santoso akan telat 18 menit dari target 13.00 WIB"*) dan mengunci agen di gerbang HITL.

### F5. Gerbang Kendali Manusia — *HITL: Stop-Before-Print*
- Setiap order berjalan melalui *state machine* eksplisit:  
  `UPLOADED` → `AUDITING` → `AWAITING_APPROVAL` *(terkunci!)* → `APPROVED` | `HELD` | `REJECTED`
- Di status `AWAITING_APPROVAL`, operator melihat **Kartu Keputusan Stop-Before-Print** berisi:
  - Ringkasan risiko berkode warna (Merah = Kritis, Kuning = Peringatan/Hemat, Hijau = Aman).
  - Kontrol keputusan interaktif:
    - `[x] Konversi N halaman link biru ke Hitam-Putih (Hemat RpX)`
    - `[x] Tandai instruksi auto-scale 94% untuk halaman margin sempit`
    - `[x] Pisahkan tray kertas A4 dan F4 di tiket mesin`
    - Radio konflik order kilat: `Terima & Geser Antrean` / `Tolak Kilat (Masuk Reguler)` / `Tahan Order & Konfirmasi Mahasiswa`
  - Input alasan opsional saat melakukan *override* risiko kritis (tercatat di *audit log*).
  - Tombol aksi: **`Setujui & Terbitkan Tiket Mesin`** atau **`Tahan & Kirim Konfirmasi WA`**.

### F6. Eksekusi Pasca-Approval (`commit_order_and_dispatch`)
Begitu operator menekan **`Setujui & Terbitkan Tiket Mesin`**, agen mengeksekusi 4 aksi nyata secara atomik:
1. **Mutasi Antrean:** Memasukkan 1–3 *sub-job* ke tabel `machine_jobs` (dan memperbarui jadwal jika order kilat disetujui).
2. **Mutasi Stok:** Mengurangi stok kertas A4/F4 dan cover jilid di tabel `inventory_items`.
3. **Generate Tiket Kerja PDF (`pdf-lib`):** Menghasilkan berkas PDF siap unduh & cetak berisi kode order, nama pelanggan sintetis, rincian instruksi terpisah untuk **Operator Printer BW** (rentang halaman + ukuran kertas + auto-scale), **Operator Printer Warna** (rentang halaman), dan **Meja Jilid** (jenis cover + catatan penggabungan).
4. **Simulasi Webhook WhatsApp:** Menembak endpoint `/api/webhooks/whatsapp`, menyimpan pesan terstruktur (rincian harga final, penghematan yang diterapkan, estimasi jam selesai) ke tabel `wa_notifications`, dan menampilkannya di *drawer* pratinjau chat mahasiswa.

### F7. 3 Skenario Demo Instan (1-Klik) & Tombol Reset Demo
Tersedia di bilah atas agar juri bisa menguji seluruh cabang logika dalam < 2 menit tanpa menyiapkan file sendiri (tetap berdampingan dengan tombol **Upload PDF Sendiri**):
1. **Skenario 1 — Skripsi Warna Nyempil & Margin Sempit:** File PDF sintetis 36 hal. (A4), 10 hal. berisi teks link biru, 2 hal. grafik penuh, dan 6 hal. memiliki margin kiri 9 mm + permintaan jilid soft cover biru.
2. **Skenario 2 — Laporan Campur A4 & F4/Folio:** File PDF sintetis 18 hal. (14 hal. A4 + 4 hal. lampiran tabel F4 215×330 mm) + stok kertas F4 menipis.
3. **Skenario 3 — Konflik Order Kilat Sidang:** File PDF sintetis 50 hal. dengan permintaan *"Kilat, butuh 35 menit lagi"* saat antrean mesin BW & jilid sudah terisi 3 order sintetis → memicu peringatan keterlambatan Order #CT-014.
- **Tombol `Reset Data Demo`:** Mengembalikan antrean awal, stok bahan, dan log ke kondisi *seed* bersih kapan saja.

---

## 4. Desain Layar & Tata Letak UI

### 4.1 Navigasi Utama (3 Tab)
1. **Meja Audit & Order** *(Halaman Utama — default saat dibuka)*
2. **Papan Antrean 3 Mesin** *(Kanban/Timeline: Printer BW | Printer Warna | Meja Jilid)*
3. **Stok, Tarif & Log WA** *(Inventori bahan, konfigurasi tarif, riwayat Tiket PDF & simulasi chat WA)*

### 4.2 Sketsa Layar Utama (3-Panel)
```text
+---------------------------------------------------------------------------------------------------+
| [CetakTepat]   [Meja Audit] [Antrean 3 Mesin (4)] [Stok & Log WA]     [Engine: Det+Gemini] [Reset]|
+-------------------------+---------------------------------------------+---------------------------+
| 1. INPUT & SKENARIO     | 2. HASIL AUDIT PDF & GERBANG HITL           | 3. LIVE AGENT TRACE       |
|                         |                                             |                           |
| [Skenario 1: Skripsi]   | [Ringkasan: 36 Hal | A4 | Soft Cover Biru]  | ✓ parse_customer_note     |
| [Skenario 2: A4 + F4]   |                                             |   "Jilid biru, hemat"     |
| [Skenario 3: Kilat!]    | [Preview Halaman Bermasalah + Garis 15mm]   | ✓ inspect_pdf_document    |
|                         |  +-------+ +-------+ +-------+              |   36p: 24 BW, 10 Link,    |
| --- atau ---            |  | | Hal 5| | Hal12 | | Hal18 |              |   2 Full Color, 6 Margin! |
| [ Drop File PDF Asli ]  |  | | 9mm! | | Link  | | Warna |              | ✓ detect_print_risks      |
|                         |  +-------+ +-------+ +-------+              |   2 Kritis, 1 Hemat       |
| Nama (Sintetis): [____] |                                             | ✓ calculate_print_quote   |
| Layanan: [Soft Cover v] | +--- STOP-BEFORE-PRINT (PERLU APPROVAL) --+ |   Rp40.200 -> Rp28.200    |
| Prioritas: ( )Reg (*)Kil| | ⚠ Margin kiri hal. 5-10 cuma 9mm        | | ✓ check_consumable_stock  |
| Target Ambil: [13:00]   | | 💡 10 hal link biru -> ubah BW (-Rp12rb) | |   A4 & Cover Biru OK    |
| Catatan Pelanggan:      | | [x] Konversi link biru ke BW            | | ✓ simulate_machine_sched  |
| [_____________________] | | [x] Auto-scale 94% halaman margin sempit| |   BW: 1m | Wrn: 1m | Jld  |
|                         | | Total: Rp40.200 -> Rp28.200             | | ⏸ AWAITING_APPROVAL       |
| [ Jalankan Audit Agen ] | | [Tahan & WA]  [Setujui & Terbitkan Tiket]| |   Menunggu keputusan...   |
|                         | +-----------------------------------------+ |                           |
+-------------------------+---------------------------------------------+---------------------------+
```

---

## 5. Arsitektur Agen AI & Kontrak Tool Calling

### 5.1 Arsitektur 2-Lapis (Deterministic Core + Optional Gemini Orchestrator)
```text
[Browser: PDF Upload + pdfjs-dist Inspector]
                    │ (PDF inspection JSON + form input)
                    ▼
        [Next.js API: /api/agent/audit]
                    │
        ┌───────────┴───────────┐
        │ Mode 1 (Default Awal) │ Mode 2 (Saat GEMINI_API_KEY aktif)
        ▼                       ▼
[Deterministic Agent Runner]   [Gemini 2.5 Flash — Native Tool Calling]
        │                       │ (auto-fallback ke Mode 1 jika timeout/error)
        └───────────┬───────────┘
                    ▼
    [7 Deterministic Tool Functions + SQLite DB]
      1. parse_customer_note
      2. inspect_pdf_document (validasi & agregasi metrik PDF)
      3. detect_print_risks
      4. calculate_print_quote
      5. check_consumable_stock
      6. simulate_machine_schedule
      ── ⏸ PAUSE: HITL GATE (status = AWAITING_APPROVAL) ──
      7. commit_order_and_dispatch (via /api/orders/[id]/approve)
```

### 5.2 Format Log *Agent Execution Trace*
Setiap pemanggilan tool mencatat baris ke `agent_traces`:
- `step_index`: urutan langkah (1..N)
- `phase`: `THOUGHT` | `TOOL_CALL` | `OBSERVATION` | `HITL_PAUSE` | `HUMAN_DECISION` | `ACTION_EXECUTED`
- `tool_name`: nama fungsi tool
- `duration_ms`: waktu eksekusi nyata
- `summary`: ringkasan singkat yang mudah dibaca operator/juri
- `payload_json`: detail input/output terstruktur (bisa di-expand di UI)

---

## 6. Skema Database (SQLite / LibSQL + Drizzle ORM)

| Tabel | Kolom Utama | Kegunaan |
| :--- | :--- | :--- |
| `orders` | `id`, `order_code`, `customer_name`, `customer_phone`, `file_name`, `page_count`, `binding_type`, `cover_color`, `is_rush`, `deadline_at`, `customer_note`, `status`, `quote_standard`, `quote_final`, `savings_amount`, `risk_summary_json`, `hitl_decisions_json`, `created_at` | Data inti pesanan & status siklus HITL. |
| `order_pages` | `id`, `order_id`, `page_number`, `paper_size`, `width_mm`, `height_mm`, `color_type`, `color_ratio`, `left_margin_mm`, `margin_risk` | Hasil audit halaman per halaman dari PDF nyata. |
| `machine_jobs` | `id`, `order_id`, `machine_type` (`BW_PRINTER` / `COLOR_PRINTER` / `BINDING_STATION`), `page_ranges`, `paper_size`, `estimated_minutes`, `start_at`, `end_at`, `status`, `is_delayed` | Antrean & jadwal pada 3 mesin produksi. |
| `inventory_items` | `id`, `sku`, `name`, `category` (`PAPER` / `COVER`), `stock_qty`, `unit`, `low_stock_threshold` | Stok kertas A4/F4 dan cover warna yang terpotong otomatis. |
| `pricing_rules` | `id`, `rule_key`, `label`, `unit_price` | Tabel tarif cetak BW, warna, jilid, dan biaya kilat. |
| `agent_traces` | `id`, `order_id`, `step_index`, `phase`, `tool_name`, `summary`, `payload_json`, `duration_ms`, `created_at` | Jejak eksekusi agen & keputusan HITL (audit log). |
| `wa_notifications` | `id`, `order_id`, `recipient_name`, `recipient_phone`, `message_body`, `webhook_status`, `sent_at` | Log simulasi webhook notifikasi WhatsApp ke mahasiswa. |

*Catatan Privasi:* Seluruh nama pelanggan (mis. *"Budi Santoso"*, *"Rina Maharani"*, *"Dimas Pratama"*) dan nomor WA (`0812-0000-01xx`) wajib 100% fiktif/sintetis.

---

## 7. Rencana Eksekusi 11 Hari & Pembagian Peran (4 Orang)

### 7.1 Pembagian Kepemilikan Kode (*Code Ownership* — Bobot 25% Final)
1. **Anggota 1 — PDF Preflight Engine & Sampel Sintetis:**
   - Modul `src/lib/pdf/inspector.ts` (`pdfjs-dist`: A4/F4, klasifikasi warna pixel vs link biru, margin kiri < 15 mm, render thumbnail + garis merah).
   - Script generator 3 file PDF sampel sintetis di `public/samples/`.
2. **Anggota 2 — Agent Orchestrator, Scheduler & HITL Engine:**
   - Modul `src/lib/agent/` (7 deterministic tools, risk engine, 3-machine scheduler + simulasi dampak *rush order*, HITL state machine, + integrasi opsional Gemini API tool calling).
   - Unit tests untuk seluruh aturan deterministik & scheduler.
3. **Anggota 3 — Database, Tiket Kerja PDF, Webhook & Deployment:**
   - Skema Drizzle + SQLite/LibSQL (`src/db/`), seed data + endpoint `Reset Demo Data`.
   - Generator Tiket Kerja PDF per mesin (`pdf-lib`) & endpoint simulasi webhook WA.
   - Live deployment aktif hingga 19 Jan 2027 + `README.md` 9 bagian wajib.
4. **Anggota 4 — Frontend UI/UX & Berkas Lomba:**
   - Layar 3-panel Meja Audit, Kartu HITL Stop-Before-Print, panel Live Agent Trace, Papan Antrean 3 Mesin, halaman Stok/Tarif/Log WA.
   - Proposal Teknis (maks. 10 hal. isi + IEEE + 3–6 screenshot), Poster 1080×1350 (+ QR Code), Video Demo 1-take (2–2,5 menit), & Surat Orisinalitas.

### 7.2 Jadwal Kerja (27 Desember 2026 – 6 Januari 2027)
- **Hari 1–2 (27–28 Des):** Scaffold Next.js + Drizzle/SQLite + seed data + script 3 PDF sampel sintetis + selesai engine `inspect_pdf_document` v1.
- **Hari 3–5 (29–31 Des):** Selesai seluruh 7 deterministic tools, scheduler 3 mesin + simulasi rush order, state machine HITL, Tiket Kerja PDF (`pdf-lib`), dan webhook WA.
- **Hari 6–7 (1–2 Jan):** Integrasi penuh Frontend 3-panel + Papan Antrean + Stok/Log WA + uji end-to-end dengan PDF asli dan 3 skenario demo.
- **Hari 8 (3 Jan):** Pasang layer opsional **Gemini API (`google-genai`)** di atas 7 tool + uji *auto-fallback* + deploy live pertama kali + *smoke test* dari perangkat lain tanpa login.
- **Hari 9–10 (4–5 Jan):** Polish UI/UX, rekam **Video Demonstrasi 1-take (~2 menit 15 detik)**, ambil 3–6 screenshot untuk Lampiran Proposal, selesaikan Proposal Teknis & Poster 1080×1350 + QR Code.
- **Hari 11 (6 Jan, sebelum 20.00 WIB):** Cek seluruh tautan publik (repo, live URL, video, QR poster), unggah 6 berkas ke `league.gdgocipb.com` minimal 4 jam sebelum batas 23.59 WIB.

### 7.3 Alur Video Demonstrasi 1-Take (±2 Menit 15 Detik)
1. **00:00 – 00:25:** Buka live URL tanpa login → klik *Skenario 1 (Skripsi)* → tunjukkan proses inspeksi PDF nyata (halaman link biru + garis merah margin 9 mm) dan *Live Agent Trace* yang berhenti di **Stop-Before-Print**.
2. **00:25 – 00:55:** Operator aktifkan toggle *"Konversi link biru ke BW"* (harga langsung turun Rp12.000) & *"Auto-scale margin"* → klik **Setujui & Terbitkan Tiket** → unduh **Tiket Kerja PDF per mesin** + lihat pratinjau WA & stok berkurang otomatis.
3. **00:55 – 01:35:** Klik *Skenario 3 (Order Kilat Sidang)* → tunjukkan simulasi konflik di **Papan Antrean 3 Mesin** (Order #CT-014 terancam telat 18 menit) → operator memilih *Tolak Kilat / Tahan & Konfirmasi WA*.
4. **01:35 – 02:15:** Unggah **file PDF bebas (nyata)** langsung dari komputer untuk membuktikan bukan data *mock* → sistem otomatis mendeteksi ukuran kertas, halaman warna, dan estimasi harga dalam hitungan detik.

---

## 8. Lampiran: Referensi Jurnal & Data Pendukung (Format IEEE)

```text
[1] B. Sasmito, "Rancang Bangun Sistem Informasi Antrian Pada Percetakan Nusantara Jaya Printing dengan Menggunakan Metode Waiting Line Berbasis Website," in Prosiding Seminar Nasional Teknologi Informasi dan Komunikasi (SENATIK), Madiun, Indonesia, 2022, pp. 665–674.

[2] I. Safitri, I. A. Hasibuan, N. U. Fitri, and N. Pujianum, "Analisis Sistem Antrian Jasa Fotocopy Menggunakan Metode Antrean dan QM For Windows," Journal Computer Science and Information Technology (JCoInT), vol. 6, no. 2, pp. 116–124, 2025.

[3] S. Sahara, M. B. Hartawan, and Z. S. Zain, "Pengembangan Layanan Print Online Berbasis Website," Jurnal Indonesia: Manajemen Informatika dan Komunikasi (JIMIK), vol. 5, no. 3, pp. 2366–2377, 2024, doi: 10.35870/jimik.v5i3.908.

[4] I. Y. Akdi, P. P. Suryadhini, and A. Oktafiani, "Rancang Ulang Penjadwalan Produksi Percetakan Bahan Kemasan menggunakan Metode Algoritma Campbell Dudeck Smith (CDS) untuk Mengurangi Total Keterlambatan di CV XYZ," e-Proceeding of Engineering, Telkom University, vol. 13, no. 3, Jun. 2026.

[5] N. Panjaitan, D. Wahyuni, and M. Tambunan, "Reduksi Produk Cacat pada Kegiatan Pencetakan," Jurnal Ilmiah Widya Teknik, vol. 16, no. 2, 2017.

[6] A. Oktaviya and E. Aryanny, "SQC and Fuzzy FMEA Reveal Defect Priorities in Fairy Tale Book Printing," Indonesian Journal of Innovation Studies, vol. 27, no. 2, 2026, doi: 10.21070/ijins.v27i2.1934.

[7] C. Nisa, S. S. Achmadi, D. Prijono, and E. Wahyuni, Pedoman Penulisan Karya Ilmiah Tugas Akhir Mahasiswa, 4th ed. Bogor, Indonesia: PT Penerbit IPB Press, 2019, ISBN 978-623-256-142-7.

[8] Pusat Data dan Teknologi Informasi Kemdiktisaintek, "Statistik Pendidikan Tinggi Indonesia," Pangkalan Data Pendidikan Tinggi (PDDikti), Jakarta, Indonesia, 2025. [Online]. Available: https://pddikti.kemdiktisaintek.go.id

[9] S. Yao et al., "ReAct: Synergizing Reasoning and Acting in Language Models," in Proc. Int. Conf. Learn. Represent. (ICLR), 2023. [Online]. Available: https://arxiv.org/abs/2210.03629

[10] H. Mozannar et al., "Magentic-UI: Towards Human-in-the-loop Agentic Systems," arXiv preprint arXiv:2507.22358, Jul. 2025. [Online]. Available: https://arxiv.org/abs/2507.22358
```
