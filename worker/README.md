# Cloudflare Worker

Worker menyediakan API HTTPS untuk aplikasi desktop. Worker mengakses Upstash Redis melalui REST API resmi; aplikasi desktop tidak pernah menerima kredensial Upstash.

## Endpoint MVP

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/v1/status` | Status Worker dan ping Redis tanpa detail rahasia |
| `POST` | `/v1/admin/invites` | Buat undangan sekali pakai; super-admin Basic Auth |
| `GET` | `/v1/admin/invites?cursor=0` | Daftar undangan yang masih dalam masa berlaku, status klaim, dan sisa TTL; super-admin Basic Auth |
| `GET` | `/v1/admin/users?cursor=0` | Daftar akun berhalaman untuk mode admin |
| `POST` | `/v1/admin/users/{username}/revoke-sessions` | Cabut semua sesi akun; akun tetap aktif |
| `POST` | `/v1/register` | Gunakan kode undangan, username, password |
| `POST` | `/v1/login` | Login; mengembalikan bearer token enam jam |
| `POST` | `/v1/logout` | Hapus sesi aktif |
| `GET` | `/v1/text` | Baca teks akun dari token sesi |
| `PUT` | `/v1/text` | Buat/perbarui teks akun |
| `DELETE` | `/v1/text` | Hapus teks akun |

Semua request berformat JSON kecuali GET status, GET/DELETE teks, dan response login/status. Route admin memakai Basic Auth lewat HTTPS. Route pengguna memakai `Authorization: Bearer <token>`. Worker tidak mempercayai username/user ID dari klien untuk menentukan record yang dibaca; identitas record diambil dari sesi yang diverifikasi.

## Menjalankan tes

Tes menggunakan fake Upstash REST endpoint dan tidak membutuhkan akun atau secret produksi:

```sh
npm ci
npm test
```

## Konfigurasi dan secret

Template nama konfigurasi ada di [`.env.example`](../.env.example), sebagai checklist saja. Worker/Wrangler tidak memuat file itu; kredensial nyata dibuat langsung di Cloudflare Secrets Store. Nilai publik Worker tetap diatur pada `wrangler.jsonc`.

1. Buat Cloudflare Secrets Store untuk akun yang akan menjalankan Worker.
2. Buat secret bernama `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SUPER_ADMIN_USERNAME`, dan `SUPER_ADMIN_PASSWORD`.
3. Hubungkan setiap secret ke Worker menggunakan binding pada `wrangler.jsonc`; ganti `REPLACE_WITH_CLOUDFLARE_SECRET_STORE_ID` dengan Store ID yang benar.
4. Nilai non-secret seperti `APP_ORIGIN`, `INVITE_TTL_SECONDS`, dan `MAX_TEXT_LENGTH` ada di `vars`. Origin harus sama persis dengan origin UI lokal, default `http://127.0.0.1:43127`.
5. Untuk nilai lokal, buat Secrets Store lokal dengan Wrangler dan isi secret lokal (jangan memakai secret production). Cloudflare Secrets Store account-level production tidak tersedia di local `wrangler dev`.

Contoh Secrets Store lokal (jalankan tanpa `--remote`, dan ganti Store ID lokal pada konfigurasi untuk pengembangan):

```sh
npx wrangler secrets-store store create app-desktop-local
npx wrangler secrets-store secret create <LOCAL_STORE_ID> --name UPSTASH_REDIS_REST_URL --scopes workers
npx wrangler secrets-store secret create <LOCAL_STORE_ID> --name UPSTASH_REDIS_REST_TOKEN --scopes workers
npx wrangler secrets-store secret create <LOCAL_STORE_ID> --name SUPER_ADMIN_USERNAME --scopes workers
npx wrangler secrets-store secret create <LOCAL_STORE_ID> --name SUPER_ADMIN_PASSWORD --scopes workers
```

Contoh pembuatan store/secret remote menggunakan terminal VS Code (Wrangler akan meminta nilai secret secara interaktif; jangan menaruh nilainya di command):

```sh
npx wrangler secrets-store store create app-desktop --remote
npx wrangler secrets-store secret create <STORE_ID> --name UPSTASH_REDIS_REST_URL --scopes workers --remote
npx wrangler secrets-store secret create <STORE_ID> --name UPSTASH_REDIS_REST_TOKEN --scopes workers --remote
npx wrangler secrets-store secret create <STORE_ID> --name SUPER_ADMIN_USERNAME --scopes workers --remote
npx wrangler secrets-store secret create <STORE_ID> --name SUPER_ADMIN_PASSWORD --scopes workers --remote
```

Gunakan akun/role Cloudflare yang memiliki izin Secrets Store. Secrets Store saat ini dapat memiliki batasan/availability beta; cek dashboard dan dokumentasi resmi untuk akun Anda. Jika fitur tersebut belum tersedia, jangan diam-diam mengganti desain: minta persetujuan untuk Worker secrets per-Worker.

## Local dev dan deployment

```sh
npm run dev
```

Untuk local dev, siapkan local Secrets Store sesuai Wrangler, lalu gunakan Store ID lokal di konfigurasi. Desktop lokal memakai Worker URL Wrangler yang sedang berjalan; untuk Worker HTTP localhost, desktop mengizinkan HTTP hanya pada loopback. Worker production wajib HTTPS.

Jalankan desktop lokal di terminal lain dengan URL Worker dev:

```sh
APP_WORKER_URL=http://127.0.0.1:8787 go run ../cmd/desktop
```

Origin browser lokal harus tetap sama dengan `APP_ORIGIN` pada konfigurasi Worker.

### Login Wrangler dari GitHub Codespaces

Gunakan device authorization flow agar browser di komputer Anda tidak perlu mencapai callback `localhost:8976` yang berjalan di container Codespaces:

```sh
cd worker
npx wrangler login --device
```

Buka URL verifikasi yang ditampilkan Wrangler di browser, masukkan kode sekali pakai dari terminal, lalu setujui akses Cloudflare. Biarkan command berjalan sampai login selesai. Verifikasi dari terminal:

```sh
npx wrangler whoami
npx wrangler deploy --dry-run
```

`wrangler login` tanpa `--device` memakai callback localhost di container; `--browser=false` hanya mencegah browser dibuka otomatis dan tidak mengganti callback tersebut. Untuk alur Codespaces ini tidak perlu membuka atau meneruskan port callback. Jangan kirim kode verifikasi, output akun, atau token melalui chat.

Jika device flow tidak tersedia, alternatifnya adalah Cloudflare API Token dengan izin minimum yang diperlukan, disimpan sebagai Codespaces Secret `CLOUDFLARE_API_TOKEN`—bukan di repo atau `.env`. OAuth device flow lebih disarankan untuk penggunaan interaktif. Login ini hanya mengautentikasi Wrangler; Store ID dan secret Upstash/super-admin tetap perlu dikonfigurasi terpisah sebelum deploy.

Untuk test environment awal (`workers.dev`), deploy lewat terminal terintegrasi VS Code:

```sh
npx wrangler login
npx wrangler deploy
```

Pastikan Secret Store IDs/bindings dan secret values sudah terpasang sebelum deploy. Smoke-test `/v1/status`, lalu uji invite, register, login, CRUD, expiry, revoke, dan error sebelum mengarahkan desktop ke Worker production.

Untuk production yang terpisah, siapkan Secret Store/bindings dan Worker environment/domain production tersendiri sebelum deploy; jangan gunakan store/token staging untuk produksi.

Untuk deploy lewat Cloudflare Dashboard tanpa menggabungkan file menjadi satu, hubungkan repository GitHub melalui Workers Builds, atur root directory ke `worker/`, install command `npm ci`, dan deploy command `npx wrangler deploy`. Jangan tempel kode multi-file ke single-file editor. Wrangler lewat VS Code tetap jalur yang direkomendasikan karena konfigurasi dan source Worker ada di repository.

## Batasan yang wajib diketahui

- Password memakai PBKDF2-HMAC-SHA-256 (310.000 iterasi) melalui Web Crypto. CPU memakai batas default paket Cloudflare karena paket Free tidak menerima `limits.cpu_ms`; uji registrasi dan login pada Worker terdeploy. Jika batas CPU tercapai, gunakan paket yang mendukung waktu CPU lebih tinggi atau tinjau perubahan desain hashing secara khusus—jangan menurunkan jumlah iterasi tanpa tinjauan keamanan.
- Username super-admin pada binding tidak boleh mengandung `:` karena mode admin memakai HTTP Basic authentication; password boleh mengandung `:`.
- Sesi berlaku 21.600 detik. Revoke menaikkan versi sesi akun; token lama ditolak pada request berikutnya.
- Undangan disimpan sebagai hash dengan Redis TTL dan dikonsumsi secara atomik.
- Metadata undangan yang tidak memuat kode asli dipertahankan sampai TTL undangan habis agar admin dapat melihat status klaim dan sisa waktu. Kode penuh hanya dikembalikan saat dibuat dan tidak dapat dipulihkan dari daftar.
- Password pendaftaran baru dibatasi 1–6 karakter ASCII huruf/angka sesuai kebutuhan aplikasi; password akun lama tetap dapat dipakai login. Password pendek mudah ditebak dan harus dipertimbangkan sebelum penggunaan massal.
- Rate limit dasar disimpan di Redis; kebijakan per user/plan/traffic tetap harus ditinjau sebelum penggunaan massal.
- Jangan commit Store ID production, token, password, `.dev.vars`, atau output CLI yang mungkin mengandung secret.

Dokumentasi resmi:

- [Upstash Redis REST API](https://upstash.com/docs/redis/features/restapi)
- [Cloudflare Secrets Store Worker binding](https://developers.cloudflare.com/secrets-store/integrations/workers/)
- [Cloudflare Wrangler](https://developers.cloudflare.com/workers/wrangler/)
