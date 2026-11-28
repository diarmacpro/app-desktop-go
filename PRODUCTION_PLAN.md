# Rencana Produksi — Aplikasi Desktop Go untuk Windows

Dokumen ini menjadi panduan agent untuk mengembangkan proyek dari repo awal sampai rilis portable Windows. Ikuti keputusan yang sudah dikonfirmasi; tandai keputusan yang belum ada dan jangan mengarang kebutuhan, endpoint, atau kredensial.

## 1. Tujuan dan arsitektur

```text
Aplikasi Go
  ├─ server UI localhost (loopback saja; berhenti saat app exit)
  └─ UI web buatan aplikasi, dibuka di browser sistem; tanpa WebView tertanam
            │ HTTPS, API HTTP/JSON (bukan WebSocket)
            ▼
      Cloudflare Worker
            │ API resmi Upstash
            ▼
      Upstash Redis
```

- Desktop tidak mengakses Upstash langsung. Cloudflare Worker adalah satu-satunya jalur ke Redis.
- Worker menggunakan API resmi Upstash Redis. Kredensial Upstash dan kredensial super-admin disimpan sebagai secret di Cloudflare Secret Store/binding Worker; jangan menaruhnya di desktop atau Redis.
- Server localhost melayani UI aplikasi, bind hanya ke `127.0.0.1` dan/atau `::1`, dimulai saat aplikasi berjalan, dan ditutup saat aplikasi keluar.
- UI localhost dijalankan dari aset/handler yang disediakan aplikasi sendiri dan dibuka lewat browser sistem default. Jangan memuat website online dan jangan menyematkan WebView.
- Worker memeriksa autentikasi dan otorisasi pada setiap operasi. Status koneksi Redis diperiksa oleh Worker dan disampaikan sebagai status ringkas ke desktop; desktop tidak menerima kredensial atau diagnostik sensitif.

## 2. Cakupan MVP yang dikonfirmasi

- Satu instance desktop melayani satu akun pengguna pada satu waktu.
- Setiap akun memiliki maksimal satu record teks aktif pada tahap awal; record dapat dibuat, dibaca, diubah, atau dihapus.
- Pengguna dapat membuat/menulis, membaca, mengubah, dan menghapus teks miliknya. Record hanya dapat diakses akun pemiliknya.
- Pengguna tidak dapat memulihkan akun sendiri.
- Super-admin menggunakan mode admin pada aplikasi, membuat/membagikan kode undangan, dan dapat mencabut seluruh sesi aktif untuk akun yang dipilih.
- Revoke sesi tidak menonaktifkan akun atau menghapus teks; pengguna dapat login kembali dengan kredensialnya.
- Pendaftaran menggunakan kode undangan, username, dan password. Setelah akun berhasil dibuat dan tersimpan, pengguna harus login untuk mengakses data.
- Kode undangan hanya dapat digunakan sekali. Masa berlakunya dihitung dalam menit dan dikonfigurasi untuk Worker.
- Sesi login berlaku enam jam sejak login. Status sesi/revoke diverifikasi melalui Redis, bukan hanya dari cache di desktop.
- UI menampilkan status Cloudflare Worker dan Upstash Redis.
- Deployment Worker dilakukan pemilik proyek secara manual dari VS Code dengan Wrangler. Distribusi desktop awal berupa portable `.exe`; pembaruan dilakukan dengan mengganti file lama.

## Status implementasi saat ini

Fondasi MVP sudah tersedia di repo: server Go loopback dan UI browser lokal, Worker modular dengan API Upstash REST, undangan sekali pakai, registrasi/login, sesi enam jam, revoke sesi akun, satu teks per akun, status Worker/Redis, fake-Redis tests, template referensi `.env.example`, serta instruksi Wrangler dan CI. Ini belum berarti siap atau sudah berjalan di production.

Verifikasi terakhir: tes Go dan `go vet` pada `./cmd/... ./internal/...`, cross-build Windows amd64, empat tes Worker, pemeriksaan sintaks JavaScript, dan `wrangler deploy --dry-run` berhasil. Panduan login Wrangler via device flow untuk Codespaces sudah tersedia; autentikasi sesi ini belum disetujui pemilik. Deployment Worker, koneksi ke Upstash nyata, benchmark CPU Worker di akun yang dipilih, dan uji runtime `.exe` pada Windows belum dilakukan.

## 3. Default implementasi untuk dikonfirmasi sebelum rilis massal

- Username ASCII 3–32 karakter, case-insensitive; password pendaftaran baru minimal 6 dan maksimal 256 karakter, wajib mengandung huruf dan angka, karakter lain diperbolehkan. Login tetap menerima password akun lama hingga 256 karakter.
- Satu teks maksimal 10.000 karakter; teks kosong diizinkan.
- Invite default berlaku 600 detik; Worker menerima konfigurasi 60–86.400 detik.
- Autentikasi admin memakai HTTP Basic melalui HTTPS; username admin tidak boleh mengandung `:`.
- UI default di `http://127.0.0.1:43127`; token disimpan di `sessionStorage` tab browser, bukan dipersistenkan desktop. Worker tetap membatasi sesi menjadi enam jam sejak login.
- Perubahan nilai batas atau perilaku sesi sebelum rilis harus tercatat di README, konfigurasi, dan tes terkait.

## 4. Prinsip keamanan dan penyimpanan

### Kredensial dan sesi

- Password akun pengguna tidak pernah disimpan plaintext atau dienkripsi untuk dapat dibaca kembali. Simpan verifier/hash password satu arah menggunakan mekanisme password hashing yang sesuai dan tersedia/terpelihara untuk runtime Worker.
- Kredensial super-admin hanya berada di Cloudflare Secret Store/binding Worker. Worker membandingkan kredensial dengan aman; jangan mencatat input admin atau mengembalikan secret ke klien.
- Buat token sesi dan kode undangan dengan cryptographically secure random generator. Simpan hanya hash/verifier token dan kode undangan di Redis, bukan nilai mentah.
- Sesi memiliki waktu kedaluwarsa enam jam. Worker memvalidasi status sesi pada setiap request; revoke super-admin harus membatalkan semua sesi aktif akun tersebut. Terapkan rate limit pada login, pendaftaran, dan endpoint admin.
- Kode undangan sekali pakai disimpan sebagai hash di Redis dengan TTL. TTL dalam menit adalah konfigurasi Worker non-secret. Penggunaan kode harus atomik agar satu kode tidak dapat dipakai untuk membuat lebih dari satu akun. Jangan simpan undangan dinamis di Secret Store binding.
- Jangan mengirim password, kode undangan, token sesi, atau kredensial layanan ke log, URL, pesan error, telemetry, atau argumen command-line.

### Data

- Isi record teks MVP tidak perlu dienkripsi sesuai keputusan saat ini; tetap validasi batas ukuran dan encoding sebelum menyimpan.
- Password, status sesi, hash token sesi, dan hash undangan diperlakukan sebagai data autentikasi sensitif.
- Gunakan namespace/key Redis yang mengikat data ke identitas dari sesi yang sudah diverifikasi Worker. Jangan mempercayai user ID bebas dari desktop untuk memilih record.
- Worker tidak mengembalikan kredensial Upstash atau rahasia konfigurasi dalam response status. Tampilkan hanya status seperti tersedia/tidak tersedia/tidak diketahui.

### Server localhost dan browser

- Bind hanya ke loopback; uji bahwa server tidak menerima koneksi dari interface jaringan lain.
- Batasi server lokal pada penggunaan yang diperlukan UI. Validasi Host/Origin, cegah CSRF dan DNS rebinding, serta gunakan token lokal/cookie yang aman bila dibutuhkan oleh desain.
- Jangan menganggap localhost otomatis terpercaya. Server lokal tidak boleh membuka akses data pengguna tanpa autentikasi yang diterima Worker.
- Aplikasi membuka UI localhost di browser sistem. Saat app ditutup, server lokal berhenti. Jangan mempertahankan proses server yatim.
- Tentukan pada Tahap 0 apakah sesi enam jam dipulihkan setelah aplikasi ditutup/dibuka kembali atau pengguna harus login ulang. Jika token disimpan di perangkat, gunakan Windows Credential Manager/DPAPI dan hapus saat logout atau kedaluwarsa.

## 5. Keputusan yang perlu ditetapkan sebelum implementasi final

Jangan mengarang jawaban untuk item berikut; catat keputusan pemilik proyek:

- Apakah sesi tab browser yang berlaku tetap dianggap sesuai, atau pengguna harus login ulang setelah app/tab ditutup.
- Apakah batas username, password, teks, invite, dan perilaku teks kosong di atas sesuai kebutuhan pemilik.
- Apakah super-admin perlu batasan jumlah invite aktif atau undangan terkait username.
- Apakah origin/port localhost dan browser auto-open sesuai cara distribusi yang diinginkan.
- Apakah perilaku status terpisah Worker/Redis dan endpoint yang terdokumentasi sudah memenuhi kebutuhan operasional.
- Pemilik, akun, domain, dan izin yang dibutuhkan untuk deploy Worker serta mengelola secret di Cloudflare/Upstash.

## 6. Tahapan kerja dan gerbang selesai

### Tahap 0 — Kebutuhan dan kontrak MVP

**Pekerjaan**

- Tinjau repo, README, dan status git sebelum mengedit; pertahankan perubahan yang sudah ada.
- Catat keputusan di bagian 4 bersama pemilik proyek. Tentukan kriteria penerimaan untuk alur admin, undangan, pendaftaran, login, CRUD teks, logout, dan revoke.
- Tetapkan kontrak Worker: operasi minimum, skema request/response, autentikasi, error, health/status, batas ukuran, dan perilaku saat Redis gagal. Jangan menciptakan endpoint/payload tanpa persetujuan.
- Pilih model key Redis yang memisahkan akun, teks, kredensial verifier, undangan, serta sesi.

**Gerbang selesai**

- Cakupan satu teks per pengguna dan alur akun disetujui.
- Keputusan sesi lintas restart, parameter username/teks, alur admin/invite, API Worker, dan target deploy tercatat.

### Tahap 1 — Fondasi Worker dan Redis

**Pekerjaan**

- Siapkan project Worker, konfigurasi development/staging/production, binding Secret Store, dan akses Upstash melalui API resmi.
- Simpan kredensial Upstash serta kredensial super-admin hanya dalam secret binding yang sesuai. Simpan konfigurasi non-secret (termasuk masa berlaku invite) sebagai konfigurasi Worker.
- Implementasikan penyimpanan credential verifier, pendaftaran yang mengonsumsi invite secara atomik, login, sesi enam jam, pemeriksaan sesi per request, revoke semua sesi akun, dan CRUD satu teks per pemilik.
- Terapkan validasi, rate limit, timeout, batas ukuran, error yang aman, dan health/status response tanpa rahasia.
- Tambahkan tes Worker menggunakan Redis/mock environment yang tidak bergantung pada kredensial produksi.

**Gerbang selesai**

- Tes membuktikan invite hanya berlaku sekali dan kedaluwarsa sesuai TTL.
- Tes membuktikan password/token tidak disimpan plaintext, sesi berakhir setelah enam jam, revoke mencabut semua sesi akun, dan pengguna tidak dapat membaca/mengubah teks pengguna lain.
- Status Redis hanya terlihat sebagai status ringkas; tidak ada secret dalam response/log.

### Tahap 2 — Server localhost dan UI web lokal

**Pekerjaan**

- Implementasikan server Go yang melayani UI lokal dan endpoint lokal minimum pada loopback.
- Buka UI di browser sistem; jangan gunakan WebView atau memuat UI dari website online.
- Tambahkan layar/alur login, pendaftaran kode undangan + username/password, tampilan status Worker/Redis, CRUD teks, dan mode admin sesuai keputusan Tahap 0.
- Pastikan server mulai bersama aplikasi dan berhenti bersih saat aplikasi keluar; tangani port bentrok dan kegagalan browser/server secara eksplisit.
- Implementasikan perlindungan browser terhadap origin asing/CSRF, validasi Host, token lokal yang aman bila diperlukan, dan batas ukuran request.

**Gerbang selesai**

- UI hanya dilayani aplikasi dari alamat loopback dan browser membuka UI lokal yang diharapkan.
- Server tidak dapat diakses lewat LAN, berhenti saat aplikasi keluar, serta tidak meninggalkan proses yatim.
- Login, daftar via invite, CRUD, admin revoke, dan tampilan status berfungsi melalui kontrak Worker uji.

### Tahap 3 — Integrasi end-to-end dan sesi

**Pekerjaan**

- Hubungkan UI lokal ke Worker menggunakan HTTPS dan API HTTP/JSON; tidak ada WebSocket dan tidak ada koneksi langsung desktop-ke-Upstash.
- Implementasikan status terpisah untuk Worker dan Redis. Worker melaporkan status Redis tanpa mengekspos token, endpoint sensitif, atau detail internal.
- Terapkan lifecycle sesi enam jam, logout, dan keputusan lintas restart. Jika sesi dipersistenkan lokal, simpan token menggunakan fasilitas Windows yang disetujui dan bersihkan saat logout/expiry.
- Verifikasi bahwa operasi revoke mengakhiri sesi aktif semua perangkat untuk akun yang dipilih, sementara akun dapat login kembali.

**Gerbang selesai**

- Pengujian end-to-end mencakup login, pendaftaran, setiap operasi teks, sesi expired, revoke, Worker gagal, Redis gagal, dan logout.
- UI tidak memberi status sukses palsu saat Worker atau Redis tidak tersedia.
- Tidak ada rahasia atau password yang terlihat dalam binary desktop, request URL, log, atau error yang ditampilkan.

### Tahap 4 — Kualitas dan keamanan

**Pekerjaan**

- Tambahkan unit test, integration test, pemeriksaan format, static analysis, dan build Windows 64-bit di CI.
- Uji input salah, abuse/rate limit, akses lintas pengguna, replay invite, race saat invite dikonsumsi, session replay setelah revoke, CSRF/cross-origin, dan server bind.
- Tinjau dependency, password hashing, random token generation, session handling, secret management, CORS/Origin/Host, TLS, logging, dan data retention.
- Dokumentasikan pengguna, mode admin, invite, login/logout, status Worker/Redis, troubleshooting, keamanan, dan batasan MVP.

**Gerbang selesai**

- Semua tes dan pemeriksaan CI wajib lulus tanpa secret produksi.
- Tidak ada temuan keamanan kritis/tinggi yang tidak ditangani atau diterima secara eksplisit.
- Uji manual membuktikan no-WebView, localhost-only, server shutdown saat app exit, dan isolasi record pengguna.

### Tahap 5 — Deploy Worker oleh pemilik dan rilis portable Windows

**Panduan deploy Wrangler di VS Code**

Agent menyiapkan konfigurasi dan instruksi; pemilik proyek menjalankan deploy menggunakan akun/aksesnya sendiri.

1. Buka folder project Worker di VS Code dan gunakan terminal terintegrasi.
2. Pastikan Wrangler yang sesuai versi project tersedia dan login ke akun Cloudflare yang benar.
3. Siapkan binding Secret Store/credential sesuai nama binding yang didefinisikan project. Masukkan secret melalui mekanisme Wrangler/Cloudflare yang aman; jangan menaruh nilai rahasia di source, command history, atau commit.
4. Isi konfigurasi non-secret untuk environment dan masa berlaku invite.
5. Deploy ke Workers.dev sebagai environment uji awal. Untuk staging/production yang terpisah, siapkan environment, domain, Secret Store, dan binding tersendiri sebelum rilis.
6. Smoke-test Worker: health, status Redis, invite sekali pakai/TTL, daftar/login, CRUD, sesi enam jam, dan revoke; pastikan response/log tidak mengungkap secret.
7. Setelah persetujuan pemilik, deploy konfigurasi production dan verifikasi kembali health serta alur minimum.
8. Catat versi/commit, environment, hasil uji, dan langkah rollback. Jangan menampilkan nilai secret dalam catatan.

**Rilis portable `.exe`**

- Build Windows 64-bit reproducible dari CI dan catat versi serta checksum.
- Tutup aplikasi versi lama sebelum mengganti file executable; buat salinan cadangan bila diperlukan, lalu salin build baru pada lokasi yang sama.
- Pastikan data cloud tidak terhapus oleh penggantian binary dan sesi lokal mengikuti keputusan sesi lintas restart.
- Uji pada Windows bersih: startup dan browser localhost, login, CRUD, status koneksi, app exit/server stop, upgrade dengan replace executable, dan rollback.
- Code-sign executable jika sertifikat tersedia dan disetujui. Jangan commit sertifikat atau private key.

**Gerbang produksi**

- Worker telah dideploy dan smoke-test oleh pemilik proyek dengan akses sah.
- Portable executable lulus uji Windows; checksum/versi dan petunjuk replace/rollback tersedia.
- Tidak ada WebView tertanam, server tidak terekspos selain loopback, desktop tidak berisi service secrets, dan semua acceptance test lulus.
- Pemilik proyek menyetujui rilis. Tanpa akses/approval, siapkan build dan panduan saja; jangan mengklaim deployment/rilis selesai.

## 7. Checklist siap produksi

- [ ] MVP satu record teks per akun dan aturan username/ukuran teks disetujui.
- [ ] Invite single-use dengan hash + TTL, password verifier, sesi enam jam, serta revoke semua sesi akun diuji.
- [ ] Akses record dipisahkan berdasarkan identitas terverifikasi Worker.
- [ ] Worker adalah satu-satunya akses ke Upstash; secret hanya pada Cloudflare dan tidak pernah ada di desktop/Redis/log.
- [ ] UI lokal dibuat aplikasi, dibuka di browser sistem tanpa WebView, dan server loopback berhenti saat app exit.
- [ ] Status Worker dan Redis akurat tanpa kebocoran detail sensitif.
- [ ] CI, tes keamanan, staging, dan uji Windows bersih lulus.
- [ ] Panduan Wrangler, portable EXE replace/rollback, versi, dan checksum tersedia.
- [ ] Pemilik proyek menyetujui deploy dan distribusi produksi.

## 8. Instruksi untuk agent

1. Baca README dan dokumen ini sebelum mengubah kode. Periksa `git status`; jangan menghapus atau menimpa perubahan yang bukan bagian tugas.
2. Mulai dari keputusan yang masih terbuka di bagian 4. Jangan mengarang API, skema, username policy, atau perilaku sesi lintas restart.
3. Kerjakan per tahap dan jalankan tes terkecil yang memverifikasi gerbang tahap tersebut.
4. Gunakan API resmi Upstash hanya dari Worker. Jangan menaruh secret di app desktop, source, atau perintah yang merekam nilainya.
5. Jangan deploy ke Cloudflare/Upstash, membuat atau menghapus resource, atau menerbitkan build tanpa akses dan persetujuan pemilik proyek.
6. Di akhir tahap, laporkan file yang diubah, tes dan hasil, keputusan yang masih terbuka, serta gerbang berikutnya. Jangan menyatakan siap produksi sebelum checklist diverifikasi.
