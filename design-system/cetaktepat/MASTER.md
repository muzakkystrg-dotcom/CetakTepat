# Design System Master File: CetakTepat (Opsi B - Offset Cobalt)

> **Status:** Disetujui 28 Desember 2026 (menggantikan tema lama *Swiss Print Preflight* `#1E3A5F` / `Fira Sans`).  
> **Stitch Final Project:** https://stitch.withgoogle.com/projects/16844310633302661605  
> **Visual Direction:** **Offset Cobalt (Production Pressroom)**  
> **Design Dials:** ENERGY `2` (Balanced, operational) | RHYTHM `2` (Guided Launchpad -> 2-col Split -> Queue/Tabs) | MOTION `1` (Subtle `150ms-200ms` state transitions only)

---

## 1. Prinsip Identitas & Anti-Slop

1. **Software Operasional Produksi Asli (Bukan Prototype Demo):**
   - Tidak ada badge `Deterministik` atau istilah AI di Topbar. Ganti dengan indikator status nyata **`3/3 Mesin Aktif`** (titik hijau statis `#15803D`, tanpa glow atau animasi pulse). Info mode engine (`Deterministik + Gemini` / `Deterministik`) ditampilkan di dalam **Drawer Jejak Eksekusi Agen** agar juri tetap bisa memeriksanya.
   - Tombol `Reset Demo` diubah menjadi tombol ikon refresh tipis tanpa kotak merah mencolok (`aria-label="Reset Demo"`, `title="Reset Demo"`).
2. **Satu Fokus Utama di Launchpad:**
   - Hapus 3 kartu skenario besar dan label uppercase spoiler di layar awal.
   - Ganti menjadi satu baris chip netral di bawah dropzone PDF: `Coba sampel:` `Skripsi 42 hal.` `Laporan A4/F4` `Order Kilat` (masalah hanya muncul setelah user mengklik audit).
3. **Pengurangan Beban Kognitif (Split 2 Kolom):**
   - Saat audit aktif, layar hanya menampilkan **2 kolom utama**: **Meja Bukti PDF (55%)** di kiri dan **Kartu Stop-Before-Print sticky (45%)** di kanan.
   - Panel 3 teknis (*Live Agent Execution Trace* + JSON payload) pindah ke **Slide-Over Drawer** yang dibuka lewat tombol `Jejak Agen: X/7 langkah · XXX ms`.
4. **Lapisan Permukaan Halus (Hindari Border Bertumpuk):**
   - Gunakan kontras permukaan (`#F7F8FA` canvas, `#FFFFFF` sheet, `#EEF2F6` tray) dan garis tipis `#DCE2EA`.
   - Bayangan hanya dipakai pada **Kartu Keputusan HITL aktif**, **Drawer Jejak Agen**, **Drawer WA**, dan **Modal**.
5. **Larangan Keras:**
   - Tidak ada em dash di teks UI atau copy.
   - Tidak ada emoji sebagai ikon UI.
   - Tidak ada gradasi biru-ungu, glassmorphism, glowing dots, atau panah kanan pada tombol CTA utama (`Periksa Dokumen`, `Setujui & Terbitkan Tiket`).
   - Tidak ada badge `AI Powered`, `Beta`, `New`, atau angka statistik fiktif.

---

## 2. Color Tokens (WCAG AA/AAA Terverifikasi)

Semua pasangan warna telah diuji memakai `contrast-check.py` (WCAG 2.x):

| Role | Hex | CSS Variable | Kontras | Status |
| :--- | :--- | :--- | :--- | :--- |
| Primary (Offset Cobalt) | `#1D4ED8` | `--color-primary` | 6.70:1 vs `#FFFFFF` | AA/AAA |
| Primary Hover | `#1E40AF` | `--color-primary-hover` | 8.72:1 vs `#FFFFFF` | AAA |
| Primary Soft Surface | `#EFF6FF` | `--color-primary-soft` | 6.16:1 vs `#1D4ED8` | AA |
| On Primary | `#FFFFFF` | `--color-on-primary` | 6.70:1 | AA |
| Background (Kertas Bersih) | `#F7F8FA` | `--color-background` | 16.80:1 vs `#0F172A` | AAA |
| Foreground (Tinta Gelap) | `#0F172A` | `--color-foreground` | 16.80:1 | AAA |
| Card / Sheet | `#FFFFFF` | `--color-card` | 17.85:1 vs `#0F172A` | AAA |
| Muted / Recessed Tray | `#EEF2F6` | `--color-muted` | 6.74:1 vs `#475569` | AA |
| Muted Foreground | `#475569` | `--color-muted-foreground` | 7.13:1 vs `#F7F8FA` | AAA |
| Border (Hairline) | `#DCE2EA` | `--color-border` | Garis tepi panel & divider | - |
| Secondary (Slate) | `#334155` | `--color-secondary` | 10.35:1 vs `#FFFFFF` | AAA |
| Accent / HITL / Hemat | `#B45309` | `--color-accent` | 5.02:1 vs `#FFFFFF` | AA |
| Accent Soft Surface | `#FEF3C7` | `--color-accent-soft` | 8.15:1 vs `#78350F` | AAA |
| Accent Ink | `#78350F` | `--color-accent-ink` | 8.15:1 vs `#FEF3C7` | AAA |
| Destructive / Margin 15mm | `#DC2626` | `--color-destructive` | 4.83:1 vs `#FFFFFF` | AA |
| Destructive Soft Surface | `#FEE2E2` | `--color-destructive-soft` | 6.80:1 vs `#991B1B` | AA |
| Destructive Ink | `#991B1B` | `--color-destructive-ink` | 6.80:1 vs `#FEE2E2` | AA |
| Success / Aman / Mesin Aktif | `#15803D` | `--color-success` | 5.02:1 vs `#FFFFFF` | AA |
| Success Soft Surface | `#DCFCE7` | `--color-success-soft` | 6.49:1 vs `#166534` | AA |
| Success Ink | `#166534` | `--color-success-ink` | 6.49:1 vs `#DCFCE7` | AA |

---

## 3. Typography (Plus Jakarta Sans + Monospace Terbatas)

- **UI, Heading & Angka Normal:** `Plus Jakarta Sans` (400, 500, 600, 700) dengan `font-variant-numeric: tabular-nums` untuk nominal Rupiah (`Rp28.200`), durasi (`60 menit`, `15 menit`), jumlah halaman (`42 hal.`), dan jam WIB (`11:42 WIB`).
- **Monospace Terbatas (`IBM Plex Mono`, 400, 500, 600):** HANYA digunakan pada:
  1. Penggaris batas jilid `0 mm` hingga `210 mm` (`15 mm` marker merah).
  2. Kode order (`#CT-014`) dan rentang halaman (`1-13, 16-42`).
  3. Nama tool dan blok payload JSON di dalam **Drawer Jejak Eksekusi Agen**.
- **Aturan Label:** Pakai *sentence case* yang ramah operator. Hindari *all-caps* lebar berlebihan dan hindari teks isi di bawah `12px`.

---

## 4. Layout, Radius & Elevasi

- **Radius:**
  - `--radius-sm: 6px` (badge/status tag/chip kecil)
  - `--radius-md: 8px` (tombol, input, dropdown, sub-tab)
  - `--radius-lg: 12px` (panel utama, kartu bukti PDF, kartu Stop-Before-Print, kolom antrean)
- **Topbar:** Sticky `56px` di desktop (`52px` di mobile). Logo `CT` (`#1D4ED8`, teks putih) + wordmark `CetakTepat`.
- **Progress Bar 3 Langkah:** `1. Pilih Dokumen` -> `2. Periksa & Putuskan` -> `3. Tiket & Antrean` (tepat di bawah topbar di Tab Meja Audit).
- **Spacing Scale:** `--space-xs: 2px`, `--space-sm: 4px`, `--space-md: 8px`, `--space-lg: 12px`, `--space-xl: 16px`, `--space-2xl: 24px`, `--space-3xl: 32px`.
- **Motion & Aksesibilitas:**
  - Transisi `150ms-200ms ease-out` hanya untuk interaksi pengguna.
  - Tidak ada animasi `pulse` / `bounce` tak berujung (titik hijau `3/3 Mesin Aktif` statis).
  - Target sentuh mobile minimal `44x44px` (`48px` di sticky dock dan switcher).
  - `cursor: pointer` untuk seluruh kontrol aktif, `focus-visible` ring `2px solid #1D4ED8`, dan hormati `prefers-reduced-motion: reduce`.
