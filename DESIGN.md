# KUBIK — catatan desain

## Arah

**Neubrutalist block-print.** KUBIK berarti "kubus": antarmuka disusun dari blok-blok kertas bertinta tebal, seperti poster cetak blok dan tiket konser. Tujuannya beda dari VELXID yang gelap dan mengkilap: KUBIK terang, hangat, kasar, dan jenaka.

## Token

| Token | Nilai | Fungsi |
| --- | --- | --- |
| `--paper` | `#FFF4D6` | Latar utama kertas krem |
| `--paper-2` | `#FFFBF0` | Latar panel lebih terang |
| `--ink` | `#111111` | Teks, garis 3px, bayangan offset keras |
| `--violet` | `#5B3EE6` | Aksi utama, sisi tiket |
| `--yellow` | `#FFD23F` | Aksen sorot, tombol salin, ringkasan |
| `--green-bg` / `--green-ink` | `#C8F5D8` / `#0B5A2C` | Status siap/aktif |
| `--red-bg` / `--red-ink` | `#FFD9DB` / `#8E1B20` | Error dan peringatan keras |

Bayangan selalu offset solid (`6px 6px 0 #111`), tanpa blur. Sudut membulat 10–16px supaya tetap ramah di layar sentuh. Garis tepi 3px. Tombol ditekan dengan menggeser posisi dan mengecilkan bayangan.

## Tipografi

- **Archivo Black** — judul, angka besar, nama proyek. Sangat tebal, terasa seperti cetakan.
- **Archivo** — isi dan label form.
- **IBM Plex Mono** — kredensial tiket, perintah SSH, nomor run, status. Monospace menegaskan bahwa isinya data teknis yang harus disalin persis.

Token diambil dari Google Fonts dengan fallback sistem; tidak ada font yang di-host sendiri.

## Motif

- **Tiket sesi**: kartu dua bagian dengan sisi kiri violet dan garis perforasi putus-putus. Stempel `AKTIF` / `BERAKHIR` miring seperti cap karet. Kredensial disusun dalam grid `dt/dd` monospace.
- **Ticker atas**: pita hitam bergerak berisi janji-janji singkat ("GRATIS, TANPA BAYAR", "TOKEN TERSIMPAN DI BROWSER"). Bisa dijeda.
- **Lencana miring**: `GRATIS, TANPA BAYAR` di hero dengan bayangan keras dan rotasi kecil.
- **Kubus logo**: dua persegi bertumpuk, kuning dan violet, bergaris tinta.

## Halaman

1. **Landing** — ticker, hero dua kolom (judul + pratinjau tiket), cara kerja, layanan, batas & risiko, CTA.
2. **Aplikasi** — sidebar kiri (DEPLOY / SESI / AKUN) dan konten kanan. Di layar sempit sidebar jadi baris gulir horizontal.
   - Beranda: kartu status repo runtime, sesi siap + tiket, sesi yang sedang disiapkan, estimasi kuota.
   - Buat RDP / Buat VPS SSH: form dua kolom dengan panel ringkasan kuning yang lengket.
   - Riwayat & Sesi, Kuota Actions, Profil Dev, Panduan, Setelan.

## Aksesibilitas

- Kontras teks utama jauh di atas 4.5:1 (tinta di atas kertas/kuning/putih; putih di atas violet).
- Semua tombol dan field punya label; pesan error memakai `role="alert"` dan `aria-invalid`.
- Modal memerangkap fokus Tab, menutup dengan Escape atau klik latar, dan mengembalikan fokus ke pemicu.
- Status sibuk memakai `role="status"`, bukan hanya warna.
- `prefers-reduced-motion` mematikan animasi ticker, loader, dan transisi.

## Suara

Santai, jujur, tanpa jargon berlebihan. Bahasa Indonesia percakapan. Risiko disebut apa adanya, bukan disembunyikan di FAQ.
