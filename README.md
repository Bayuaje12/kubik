# KUBIK

RDP Windows, desktop Ubuntu, dan VPS SSH gratis yang ditenagai GitHub Actions milikmu sendiri.

KUBIK cuma situs statis. Tidak ada backend, tidak ada database, tidak ada pembayaran, tidak ada akun KUBIK. Token GitHub kamu disimpan di `localStorage` browser dan semua permintaan dikirim langsung dari browser ke `api.github.com`.

## Cara pakai

1. Buka situs (GitHub Pages): `https://bayuaje12.github.io/kubik/`
2. Buat personal access token di GitHub → Settings → Developer settings:
   - **Classic token**: centang scope `repo` dan `workflow`.
   - **Fine-grained token**: beri izin Administration (baca tulis), Contents (baca tulis), Workflows (baca tulis), Actions (baca tulis) dan izinkan akses ke repo runtime.
3. Tempel token di KUBIK, tekan **Hubungkan GitHub**.
4. Di Beranda, tekan **Siapkan repo sekarang**. KUBIK membuat repo private `kubik-runtime` (bisa diganti di Setelan) lalu menulis tiga workflow dan README ke dalamnya.
5. Buka **Buat RDP** atau **Buat VPS SSH**, isi form, tekan Deploy. Tunggu 2–9 menit; tiket sesi (host, port, username, password) muncul di dialog, Beranda, dan Riwayat.
6. Sambungkan dengan Remote Desktop (Windows), browser lewat Web VNC atau `xfreerdp` (Ubuntu), atau `ssh -p PORT USER@bore.pub` (VPS).

Situs harus dibuka lewat `http://` atau `https://` supaya workflow di folder `workflows/` bisa diambil browser. Membuka `index.html` langsung dari penyimpanan (`file://`) tidak akan bekerja.

## Layanan

| Layanan | Runner | Akses | Durasi |
| --- | --- | --- | --- |
| RDP Windows Server 2022 / 2025 | `windows-2022` / `windows-2025` | RDP lewat `bore.pub` | 1 jam / 3 jam / 5,5 jam |
| Desktop Ubuntu 22.04 / 24.04 (XFCE) | `ubuntu-22.04` / `ubuntu-24.04` | xRDP lewat `bore.pub` + Web VNC lewat cloudflared | 1 jam / 3 jam / 5,5 jam |
| VPS SSH Ubuntu 24.04 | `ubuntu-24.04` | SSH lewat `bore.pub` | 1 jam / 3 jam / 5,5 jam |

Preset aplikasi (best-effort, butuh koneksi ke repositori paket OS):

- **Windows** (Chocolatey): Coding = VS Code; Grafis = GIMP, Inkscape, Krita; Office = LibreOffice Fresh. Standard = kosong.
- **Linux** (apt): Coding = Neovim, tmux, pip; Grafis = GIMP, Inkscape, Krita; Office = LibreOffice Writer dan Calc. Standard = kosong.
- **VPS SSH**: Ubuntu 24.04 polos (tanpa preset aplikasi).

Wallpaper dan startup script opsional. Startup script jalan sekali setelah sesi siap, maksimal 3 menit; log di `Desktop\startup-log.txt` (Windows), `Desktop/startup-log.txt` (Ubuntu), atau `~/kubik-startup.log` (SSH).

## Isi repo

```
index.html            halaman landing + aplikasi (SPA hash router)
styles.css            UI neubrutalist
app.js                seluruh logika klien (API GitHub, deploy, tiket, kuota, profil)
workflows/            sumber workflow yang disalin ke repo runtime
  rdp-windows.yml
  rdp-ubuntu.yml
  vps-ssh.yml
  README.md
DESIGN.md             catatan desain visual
```

Saat deploy atau sinkronisasi, KUBIK membaca `workflows/*` dari origin situs lalu menulisnya ke `.github/workflows/*` di repo runtime milikmu. Repo runtime menyimpan tiket sesi di `status/<runId>.json`.

## Batas dan risiko

- **Kuota gratis GitHub Actions**: 2.000 menit per bulan untuk repo private. Job Windows dihitung 2x, Linux 1x. Halaman **Kuota Actions** di KUBIK hanya estimasi dari riwayat run repo runtime; angka resmi ada di GitHub Settings → Billing.
- **Batas 6 jam per job** GitHub; KUBIK membatasi sesi maksimal 5,5 jam supaya sempat teardown.
- **Repo runtime wajib private**. Kalau publik, kredensial sesi di `status/` bisa dilihat siapa pun. KUBIK menampilkan peringatan bila mendeteksi repo publik.
- **Tunnel publik**: `bore.pub` dan `trycloudflare.com` adalah endpoint publik. Jangan bagikan tiket sesi; ganti password bila mencurigai kebocoran.
- **Token di browser**: token tersimpan di `localStorage`. Jangan pakai KUBIK di perangkat bersama; tekan **Keluar** untuk menghapus token. Profil dan riwayat konfigurasi lokal tetap tersimpan sampai dibersihkan.
- **Ketentuan GitHub**: pemakaian runner gratis untuk RDP/VPS berisiko dianggap melanggar kebijakan GitHub (penyalahgunaan layanan gratis) dan bisa berujung pembatasan akun atau penagihan. Memakai repo public menghindari kuota private tetapi membuat kode workflow dan tiket sesi terbuka; jangan lakukan itu. Pakai dengan risiko sendiri.
- Semua data di runner hilang saat sesi berakhir; tidak ada penyimpanan permanen.

## Pengembangan lokal

```bash
cd kubik
python3 -m http.server 8099
# buka http://127.0.0.1:8099/
```

Tidak ada langkah build. Setelah mengubah `workflows/*`, naikkan `WORKFLOWS_VERSION` di `app.js` supaya KUBIK mendeteksi repo runtime perlu sinkron ulang.
