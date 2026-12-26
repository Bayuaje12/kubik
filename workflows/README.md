# Repo runtime KUBIK

Repo ini dikelola otomatis oleh KUBIK. Isinya tiga workflow GitHub Actions yang membuat sesi sementara saat dipicu dari panel KUBIK:

- `.github/workflows/rdp-windows.yml` untuk RDP Windows Server 2022 atau 2025.
- `.github/workflows/rdp-ubuntu.yml` untuk desktop Ubuntu 22.04 atau 24.04 lewat xRDP dan Web VNC.
- `.github/workflows/vps-ssh.yml` untuk VPS SSH Ubuntu.

Folder `status/` berisi tiket sesi (host, port, username, password, waktu kedaluwarsa) yang ditulis oleh workflow. Jangan jadikan repo ini publik kalau tidak ingin tiket dan riwayat sesi terlihat orang lain.

Berkas di repo ini ditimpa setiap kali kamu menekan "Sinkronkan workflow" di panel KUBIK. Jangan edit manual kecuali kamu paham risikonya.

Catatan: menjalankan RDP atau VPS di runner GitHub Actions berpotensi melanggar syarat layanan GitHub dan bisa membuat akun kena pembatasan. Pakai dengan risiko sendiri.
