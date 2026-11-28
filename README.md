# Aplikasi Desktop Go untuk Windows

## Tujuan MVP

Membuat aplikasi Windows dengan Go yang sederhana untuk dijalankan dan digunakan. Aplikasi membuat UI web sendiri, menjalankan UI tersebut di localhost, lalu membukanya di browser sistem. Aplikasi **tidak menyematkan WebView dan tidak memuat halaman online sebagai UI**. Server hanya menerima koneksi loopback, dan berhenti saat aplikasi desktop ditutup.

Setiap instance aplikasi melayani satu akun pengguna dalam satu waktu. MVP mengelola **maksimal satu teks per akun**: pengguna dapat membuat/menulis, membaca, mengubah, dan menghapus teks miliknya. Setiap akun hanya dapat mengakses teks miliknya sendiri.

## Arsitektur

```text
Aplikasi Go (server UI localhost)
        │ HTTPS, API HTTP/JSON (tanpa WebSocket)
        ▼
Cloudflare Worker
        │ API resmi Upstash Redis
        ▼
Upstash Redis
```

- Aplikasi desktop hanya mengakses Cloudflare Worker melalui HTTPS. Aplikasi tidak terhubung langsung ke Redis.
- Worker menggunakan API resmi Upstash Redis. Kredensial Upstash disimpan pada Cloudflare Secret Store dan di-bind ke Worker, bukan ditanam dalam aplikasi desktop.
- Worker mengautentikasi pengguna dan memeriksa otorisasi pada setiap operasi; identifier akun dari klien saja tidak dianggap sebagai autentikasi.
- UI menampilkan status koneksi Worker dan status Redis. Pemeriksaan Redis dilakukan oleh Worker; Worker mengirim status ringkas ke UI tanpa membocorkan kredensial atau detail sensitif.
- Data teks pengguna tidak dienkripsi untuk MVP. Password pengguna dan sesi tetap harus dilindungi: jangan simpan password plaintext; gunakan password hash/verifier. Simpan hanya hash token sesi di Redis dan cocokkan dengan token pada perangkat saat setiap permintaan.
- Implementasi awal menyimpan token sesi di `sessionStorage` tab browser; Worker tetap memberlakukan batas enam jam sejak login. Server lokal berhenti saat app ditutup. Token tidak dipersistenkan oleh aplikasi desktop, tetapi tab browser yang dibiarkan terbuka dapat mempertahankan `sessionStorage` sampai tab/browser ditutup.
- Default implementasi: username ASCII 3–32 karakter, case-insensitive; password baru minimal 6 dan maksimal 256 karakter, wajib mengandung huruf dan angka, karakter lain diperbolehkan; akun lama tetap dapat login; teks maksimal 10.000 karakter dan teks kosong diizinkan.

## Akun, undangan, dan sesi

- Super-admin menggunakan mode admin pada aplikasi dan kredensial admin yang disimpan di Cloudflare Secret Store binding Worker.
- Super-admin membagikan kode undangan sekali pakai. Pengguna memasukkan kode, username, dan password melalui UI localhost. Setelah Worker memvalidasi dan menyimpan akun, pengguna harus login.
- Masa berlaku undangan dikonfigurasi dalam menit sebagai konfigurasi Worker non-secret. Simpan hash undangan sekali pakai di Redis dengan TTL; jangan simpan kode dinamis di Secret Store binding.
- Sesi login berlaku enam jam sejak login. Super-admin dapat mencabut semua sesi aktif milik suatu akun; akun tetap aktif dan pengguna dapat login kembali. Pengguna tidak dapat memulihkan akun sendiri.

## Batas keamanan

- Server UI bind hanya ke `127.0.0.1` dan/atau `::1`; jangan mengeksposnya ke LAN atau internet.
- UI localhost bukan pengganti autentikasi Worker. Lindungi operasi lokal dari akses browser lintas-origin/CSRF dan jangan percaya user ID yang dikirim klien sebelum autentikasi berhasil.
- Jangan menaruh password admin, kredensial Upstash, token, atau secret Worker dalam build desktop, URL, log, atau pesan error.
- Password tidak dienkripsi untuk dibaca kembali: simpan verifier hash satu arah yang sesuai. Token sesi dan undangan harus acak kuat; simpan representasi hash di Redis.
- Logout/revoke sesi tidak menghapus teks atau akun. Token tidak dipersistenkan aplikasi desktop; konfirmasi bahwa perilaku tab `sessionStorage` ini sesuai sebelum rilis massal.

## Deploy dan pembaruan

Worker akan dideploy oleh pemilik proyek dari VS Code menggunakan Wrangler. Panduan langkah demi langkah disiapkan di [PRODUCTION_PLAN.md](./PRODUCTION_PLAN.md); agent tidak boleh mengklaim Worker telah dideploy tanpa benar-benar melakukannya dengan akses yang sah.

Distribusi awal berupa portable `.exe`: tutup aplikasi yang sedang berjalan, lalu ganti file lama dengan build baru. Rencana produksi dan kriteria penerimaan ada di [PRODUCTION_PLAN.md](./PRODUCTION_PLAN.md).

## Membangun aplikasi desktop

Persyaratan: Go 1.24 atau lebih baru. Aplikasi desktop menggunakan standard library Go dan tidak memerlukan WebView.

```sh
go test ./cmd/... ./internal/...
go build -o app-desktop-go.exe ./cmd/desktop
```

Jika memasang dependency Worker di `worker/node_modules`, gunakan package Go yang eksplisit seperti di atas agar tool Go tidak memindai direktori dependency JavaScript.

Untuk menjalankan UI secara lokal dengan Worker yang sudah tersedia:

```sh
APP_WORKER_URL=https://<nama-worker>.<akun>.workers.dev go run ./cmd/desktop
```

`APP_WORKER_URL` bukan secret dan dipakai untuk `go run` jika build tidak menyematkan URL. Untuk build portable, masukkan URL Worker yang disetujui saat build melalui `-ldflags "-X main.workerURL=https://..."`; URL yang disematkan selalu diprioritaskan daripada environment agar `.exe` memakai Worker yang benar. Worker harus mengizinkan origin `http://127.0.0.1:43127`. Jangan masukkan token Upstash atau password admin ke build.

## Memulai Worker

Template konfigurasi tersedia di [.env.example](./.env.example). File itu hanya referensi—aplikasi dan Wrangler tidak memuatnya otomatis. URL Worker dapat diberikan melalui environment variable `APP_WORKER_URL`; kredensial Upstash dan super-admin harus dibuat langsung di Cloudflare Secrets Store, bukan di file `.env`.

Untuk login Wrangler dari GitHub Codespaces gunakan `npx wrangler login --device`; device flow menghindari callback `localhost` yang hanya dapat dijangkau di container. Langkah lengkap ada di [worker/README.md](./worker/README.md), bersama panduan tes lokal, Secrets Store, dan deployment. Titik masuk agent berikutnya ada di [index.md](./index.md), dengan kondisi kerja terkini di [checkpoint.md](./checkpoint.md).
