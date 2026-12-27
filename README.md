# CetakTepat

Asisten agen AI pra-cetak dan penjadwalan multi-mesin untuk usaha fotokopi, print, dan jilid sekitar kampus.

## 1. Ringkasan & Masalah

Operator fotokopi dan jilid sering menghadapi empat sumber cetak ulang dan keterlambatan saat puncak tugas akhir:

1. **Halaman warna tipis (link biru):** halaman yang dikira hitam-putih ternyata memuat hyperlink biru sehingga tagihan membengkak atau harus dipilah manual.
2. **Ukuran kertas campur A4 & F4/Folio (215 × 330 mm):** lampiran F4 di dalam dokumen A4 terpotong bila tidak dipisahkan ke tray berbeda.
3. **Margin kiri sempit (< 15 mm):** teks sisi kiri tertutup lem atau lakban jilid.
4. **Order kilat tanpa simulasi antrean:** menyela antrean printer BW, printer warna, dan meja jilid secara manual membuat pesanan lain melewati tenggat.

CetakTepat membedah berkas PDF secara nyata di browser, menghitung tarif standar dan opsi hemat secara deterministik, memecah pekerjaan ke 3 mesin, dan **berhenti di gerbang persetujuan manusia (*Stop-Before-Print*)** sebelum tiket kerja diterbitkan atau stok bahan dipotong.

## 2. Live Demo

- **URL Publik (tanpa login):** `https://cetaktepat.cetaktepat.workers.dev`
- **Hosting:** Cloudflare Workers + Cloudflare D1 (SQLite terdistribusi) dengan isolasi sesi per pengunjung melalui cookie `ct_workspace_id`.

## 3. Fitur Utama & Gerbang HITL

- **Inspeksi PDF nyata (`pdfjs-dist`):** deteksi dimensi MediaBox (A4, F4/Folio, Letter, Lainnya), rasio piksel warna per halaman (`BW`, `ACCIDENTAL_COLOR`, `FULL_COLOR`), dan margin kiri `< 15 mm` lengkap dengan pratinjau halaman dan garis batas merah 15 mm.
- **Kalkulasi tarif transparan & opsi hemat:** perbandingan langsung biaya standar vs konversi halaman link biru ke BW berdasarkan tabel `pricing_rules`.
- **Penjadwalan 3 mesin berurutan (*dependency-aware*):** Printer BW cepat (40 hal./menit), Printer Warna (8 hal./menit), dan Meja Jilid (Lakban 4 mnt, Soft Cover 12 mnt, Hard Cover 25 mnt).
- **Simulasi dampak order kilat:** menghitung keterlambatan pesanan yang sudah ada bila order kilat menyela antrean.
- **Gerbang *Human-in-the-Loop* (`AWAITING_APPROVAL`):** tidak ada mutasi stok, antrean mesin, atau penerbitan tiket PDF sebelum operator menyetujui. Mendukung deteksi bentrok versi antrean (`queueVersion` / HTTP `409`).
- **Eksekusi pasca-persetujuan:** pembaruan jadwal mesin, pemotongan stok, pembuatan **Tiket Kerja PDF** (`pdf-lib`), dan simulasi log webhook WhatsApp.

## 4. Arsitektur & 7 Tool Agen

Mesin inti berjalan 100% deterministik (perhitungan halaman, warna, margin, stok, jadwal, dan harga tidak pernah diserahkan ke LLM). Apabila `GEMINI_API_KEY` aktif, layer opsional `@google/genai` membantu membaca niat catatan pelanggan dan merangkum rekomendasi operator dalam Bahasa Indonesia dengan *auto-fallback* otomatis ke mode deterministik.

Urutan kanonis `PIPELINE_STEPS`:

1. `parse_customer_note` — Analisis catatan pelanggan
2. `inspect_pdf_document` — Validasi metrik PDF nyata
3. `calculate_print_quote` — Kalkulasi tarif standar & hemat
4. `check_consumable_stock` — Cek stok kertas & cover
5. `simulate_machine_schedule` — Simulasi antrean 3 mesin & konflik kilat
6. `detect_print_risks` — Evaluasi risiko pra-cetak
7. `commit_order_and_dispatch` — Terbitkan tiket mesin, potong stok & WA (hanya setelah persetujuan HITL)

## 5. Skema Database (7 Tabel)

Mendukung dual driver Drizzle ORM: **SQLite/LibSQL lokal** (`src/db/local.ts`) dan **Cloudflare D1** (`src/db/d1.ts`), ditukar otomatis pada build Cloudflare lewat alias webpack di `next.config.ts`. Seluruh tabel terisolasi per `workspace_id` dengan indeks dan *composite unique constraint*:

| Tabel | Kegunaan |
| :--- | :--- |
| `orders` | Data inti pesanan, status siklus HITL, harga, risiko, keputusan operator |
| `order_pages` | Hasil audit halaman per halaman (ukuran, warna, rasio, margin kiri) |
| `machine_jobs` | Antrean dan jadwal terurut pada 3 mesin produksi |
| `inventory_items` | Stok kertas A4/F4 dan cover warna yang berkurang saat persetujuan |
| `pricing_rules` | Tarif cetak BW/warna per ukuran, biaya jilid, dan biaya kilat |
| `agent_traces` | Jejak eksekusi tool agen dan keputusan manusia per order |
| `wa_notifications` | Riwayat simulasi webhook notifikasi WhatsApp |

Selain 7 tabel inti di atas, terdapat 2 tabel kunci konkurensi internal (`order_decisions` dan `workspace_revisions`) serta trigger `trg_inventory_non_negative` pada `inventory_items` untuk menjamin atomisitas persetujuan order dan mencegah stok negatif saat permintaan paralel di LibSQL lokal maupun Cloudflare D1.

Skema migrasi tersedia di `drizzle/0000_init.sql` (inisialisasi bersih), `drizzle/0001_workspace_isolation.sql` (isolasi workspace), `drizzle/0002_audit_queue_version.sql` (kolom versi antrean per order), dan `drizzle/0003_atomicity_locks.sql` (tabel kunci atomik & trigger stok).

## 6. 3 Skenario Demo Sintetis

Tersedia langsung di `public/samples/` sebagai tombol 1-klik (berdampingan dengan unggah PDF sendiri):

1. **Skenario 1 (`skenario-1-skripsi-margin.pdf`):** 36 hal. A4 (24 BW, 10 link biru tipis, 2 grafik penuh, 6 margin kiri ~9,2 mm), Soft Cover Biru.
2. **Skenario 2 (`skenario-2-laporan-campur-f4.pdf`):** 18 hal. campur (14 A4 + 4 lampiran tabel F4 215×330 mm) saat stok kertas F4 tersisa 10 lembar.
3. **Skenario 3 (`skenario-3-rush-sidang.pdf`):** 50 hal. A4 (46 BW, 4 grafik penuh) kilat 35 menit, Hard Cover Biru — menggeser antrean `#CT-014` melewati tenggat.

## 7. Menjalankan Secara Lokal

Prasyarat: Node.js 20+ dan npm.

```bash
npm install
cp .env.example .env.local
npm run samples:generate
npm run db:seed
npm run dev
```

Buka `http://localhost:3000`. Aplikasi langsung terbuka ke **Meja Audit** tanpa layar login. Variabel opsional `GEMINI_API_KEY` dapat diisi di `.env.local` untuk mengaktifkan mode `Det + Gemini`.

## 8. Deploy Cloudflare Workers + D1

Aplikasi menggunakan `@opennextjs/cloudflare` dengan `wrangler.jsonc`:

```bash
npm run cf:build
npx wrangler login
npx wrangler d1 create cetaktepat-db
# salin database_id ke wrangler.jsonc
npx wrangler d1 execute cetaktepat-db --remote --file=drizzle/0000_init.sql
npx wrangler secret put GEMINI_API_KEY # opsional
npm run cf:deploy
```

Untuk memperbarui skema database D1 lama ke skema isolasi workspace:

```bash
npx wrangler d1 execute cetaktepat-db --remote --file=drizzle/0001_workspace_isolation.sql
```

## 9. Pengujian & Privasi Data Sintetis

- **Unit & integrasi (`tsx --test`):** `npm test` (mencakup helper & render PDF nyata serta tool deterministik, scheduler, dan gerbang HITL).
- **Typecheck & build:** `npm run typecheck`, `npm run build`, dan `npm run cf:build`.
- **Privasi data:** seluruh nama pelanggan, nomor telepon (`0812-0000-01xx`), dokumen sampel PDF, dan notifikasi WhatsApp simulasi bersifat 100% sintetis/fiktif. Tidak ada integrasi API WhatsApp berbayar atau penyimpanan data pribadi nyata.
