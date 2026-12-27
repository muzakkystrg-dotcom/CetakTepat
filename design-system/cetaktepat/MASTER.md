# Design System Master File — CetakTepat

> **LOGIC:** Saat membangun halaman apa pun di CetakTepat, cek `design-system/cetaktepat/pages/[page-name].md` terlebih dahulu. Jika ada, aturannya menggantikan bagian terkait di file Master ini. Jika tidak ada, ikuti seluruh aturan di bawah secara ketat.

---

**Project:** CetakTepat — Asisten Agen AI Pra-Cetak & Penjadwalan Multi-Mesin Fotokopi Kampus  
**Visual Direction:** **Swiss Print Preflight** (Opsi 1 — Disetujui 27 Desember 2026)  
**Catalog Base:** `ui-ux-pro-max` (*Swiss Modernism 2.0* + *Academic/Publishing Palette* + *Dashboard Data Typography*) + `antislop-ui` + `frontend-design`  
**Design Dials:** Variance `5/10` (Balanced/Rational) | Motion `3/10` (Subtle, purpose-only) | Density `8/10` (Dense operational workspace)

---

## 1. Visual Identity & Prinsip Inti

1. **Ground Kertas Terang (`#F8FAFC` & `#FFFFFF`):** Dipakai di ruang fotokopi terang benderang dan membuat *preview* halaman PDF putih + garis merah batas margin jilid `< 15 mm` kontras seketika.
2. **Permukaan Datar & Garis Tegas:** Gunakan batas tipis `1px solid #CBD5E1` dan radius terkendali (`4px–8px`), bukan kartu melayang dengan bayangan tebal atau bentuk *pill* di mana-mana. Bayangan hanya dipakai untuk *drawer/modal* dan kartu aktif **HITL Stop-Before-Print**.
3. **Warna Semantik Ketat (Bukan Hiasan):**
   - Biru Tinta (`#1E3A5F`) → Aksi utama, navigasi aktif, struktur.
   - Merah Kritis (`#DC2626`) → Garis batas margin `< 15 mm`, bentrok deadline *rush order*, stok habis, tombol tolak.
   - Amber Hemat/Peringatan (`#B45309`) → Halaman warna nyempil (link biru), opsi hemat, status `AWAITING_APPROVAL`.
   - Hijau Aman (`#15803D`) → Status lolos audit / *approved* / tiket terbit.
4. **Nol AI-Slop:** Dilarang gradasi biru-ungu, *glassmorphism* berlebihan, emoji sebagai ikon UI, badge "AI Powered" menyala/berkedip, atau angka statistik karangan.

---

## 2. Color Tokens (WCAG AA/AAA Terverifikasi)

| Role | Hex | CSS Variable | Kontras |
| :--- | :--- | :--- | :--- |
| Primary (Tinta Cetak) | `#1E3A5F` | `--color-primary` | 11.50:1 vs `#FFFFFF` (AAA) |
| On Primary | `#FFFFFF` | `--color-on-primary` | — |
| Secondary (Slate) | `#334155` | `--color-secondary` | 10.35:1 vs `#FFFFFF` (AAA) |
| On Secondary | `#FFFFFF` | `--color-on-secondary` | — |
| Accent / Warning / HITL | `#B45309` | `--color-accent` | 5.02:1 vs `#FFFFFF` (AA) |
| On Accent | `#FFFFFF` | `--color-on-accent` | — |
| Accent Soft Surface | `#FEF3C7` | `--color-accent-soft` | Latar kartu peringatan/hemat |
| Background (Kertas) | `#F8FAFC` | `--color-background` | 17.06:1 vs `#0F172A` (AAA) |
| Foreground (Tinta Gelap) | `#0F172A` | `--color-foreground` | — |
| Card / Sheet | `#FFFFFF` | `--color-card` | 17.85:1 vs `#0F172A` (AAA) |
| Muted Surface | `#E9EEF5` | `--color-muted` | 6.50:1 vs `#475569` (AA) |
| Muted Foreground | `#475569` | `--color-muted-foreground` | — |
| Border | `#CBD5E1` | `--color-border` | Garis tepi grid & kartu |
| Destructive / Critical | `#DC2626` | `--color-destructive` | 4.83:1 vs `#FFFFFF` (AA) |
| Destructive Soft Surface | `#FEE2E2` | `--color-destructive-soft` | Latar temuan kritis / telat |
| Success / Approved | `#15803D` | `--color-success` | 5.02:1 vs `#FFFFFF` (AA) |
| Success Soft Surface | `#DCFCE7` | `--color-success-soft` | Latar status aman/selesai |

---

## 3. Typography (*Dashboard Data* Pairing)

- **UI & Heading Font:** `Fira Sans` (400, 500, 600, 700) — bersih, tegas, mudah discan cepat pada tabel padat.
- **Data & Trace Font:** `Fira Code` (400, 500, 600) — khusus untuk data teknis agar angka lurus sejajar (`font-variant-numeric: tabular-nums`):
  - Kode order (`#CT-014`)
  - Dimensi & margin (`215×330 mm`, `9.2 mm`)
  - Rentang halaman (`1-13, 16-40`)
  - Nominal Rupiah (`Rp28.200`, `-Rp12.000`)
  - Nama tool & durasi di *Live Agent Execution Trace* (`inspect_pdf_document · 142ms`)
- **Aturan Label:** Pakai *sentence case* yang jelas, hindari *all-caps* lebar berlebihan dan hindari teks isi di bawah `12px`.

```css
@import url('https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600&family=Fira+Sans:wght@400;500;600;700&display=swap');
```

---

## 4. Layout, Spacing & Elevation

- **Density `8/10`:** `--space-xs: 2px`, `--space-sm: 4px`, `--space-md: 8px`, `--space-lg: 12px`, `--space-xl: 16px`, `--space-2xl: 24px`.
- **Radius:** `--radius-sm: 4px` (badge/tag), `--radius-md: 6px` (input, tombol, sel tabel), `--radius-lg: 8px` (panel & kartu utama).
- **Struktur Layar Utama (3-Panel Operasional, Top Bar Tetap 56px):**
  1. Kiri (`300px–320px`): Skenario Demo 1-Klik + Upload PDF Nyata + Form Ringkas Order.
  2. Tengah (`1fr` dominan): Ringkasan Audit + Preview Halaman PDF (dengan garis merah batas margin 15 mm) + **Kartu HITL Stop-Before-Print** (fokus visual utama).
  3. Kanan (`320px–340px`): *Live Agent Execution Trace* kronologis (bisa diperluas per langkah).
- **Responsif:** Pada layar `< 1200px`, panel kanan pindah ke bawah atau dapat dibuka lewat tab; nol *horizontal scroll* pada `375px–1440px`.

---

## 5. Motion & Aksesibilitas

- Transisi mikro `150ms–200ms ease-out` hanya untuk respons interaksi pengguna (toggle opsi hemat yang mengubah harga, buka detail trace, pindah tab).
- Dilarang animasi *pulse/bounce* tak berujung (titik status hanya menandakan kondisi aktif nyata tanpa *glow*).
- Semua tombol & kontrol memiliki `cursor: pointer`, target klik nyaman, dan `focus-visible` ring `2px solid #1E3A5F`.
- Hormati `@media (prefers-reduced-motion: reduce)`.
