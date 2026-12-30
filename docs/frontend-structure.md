# Struktur frontend

Komponen halaman menyusun tampilan dan memegang alur data. Bagian yang dipakai lintas halaman berada di modul tersendiri agar halaman tidak saling mengimpor.

| Lokasi | Tanggung jawab |
| --- | --- |
| `web/routes.tsx` | Adapter route ke halaman. |
| `web/context.ts` | Tipe dan akses context aplikasi; tidak mengimpor halaman. |
| `web/lib/paths.ts` | Pembentukan URL, tab, dan filter URL, tanpa komponen React. |
| `web/hooks/useTaskReadState.ts` | Status baca, persistensi, pembersihan task terhapus, dan visibility listener. Dipakai App sebagai sumber data bersama sidebar dan inbox. |
| `web/hooks/useBotChoice.ts` | Pilihan bot/mesin/model, reset saat penugasan berubah, dan kesiapan akun. |
| `web/components/ChatComposer.tsx` | Input pesan, keyboard/mention, paste, drag/drop, dan lampiran; isi serta aksi kirim dikontrol pemanggil. |
| `web/components/composer/` | Chip bot/model/URL, ikon, dan tipe input composer. Digunakan chat baru, thread, AskPanel, dan aksi temuan. |
| `web/components/thread/` | Renderer pesan tersimpan/streaming, lampiran pesan, aktivitas, dan pemilih mode. Tidak mengelola draf atau pengiriman jaringan. |
| `web/components/report/` | Baris temuan bersama, referensi tugas terhapus, galeri bukti, serta preferensi grid/list. |
| `web/components/ConversationRow.tsx` | Tampilan percakapan dengan status baca dan callback navigasi dari pemanggil. |
| `web/components/CopyImageButton.tsx` | Salin gambar dan umpan balik hasil, dipakai lampiran pesan dan galeri bukti. |
| `web/components/PageHeader.tsx` | Kepala halaman satu baris 52 px: induk, judul, dan keterangan di kiri; tab dan aksi di kanan. Dipakai semua halaman. Garis bawahnya segaris dengan garis puncak panel dan garis pertama di rel sidebar. Diuji `check:page-header`. |
| `web/components/TabBar.tsx` | Tab berbentuk pil dengan navigasi papan ketik, dipasang di `tabs` milik `PageHeader`. Tab aktif dikontrol pemanggil. |
| `web/components/Tooltip.tsx` | Keterangan untuk tombol ikon tanpa label, dirender di `body`. Mengisi `aria-label` anak yang belum punya. |
| `web/components/TabTools.tsx` | Alat milik tab yang terbuka. Halaman memasang `ToolRow` di bawah `PageHeader`; isi tab menulis `<TabTools end={aksi}>saklar</TabTools>` dan isinya muncul di sana lewat portal. Barisnya hilang kalau tab tidak punya alat. Tanpa `TabToolsProvider`, isinya tampil di tempat. |
| `web/components/Sidebar.tsx`, `SidebarRail.tsx`, `SidebarPanel.tsx` | Sidebar dua bagian. Rel ikon 52 px memuat hal yang berlaku global (lipat, project baru, cari, notifikasi, sedang berjalan, memori, analitik, pengaturan, tema). Panel memuat pemilih project, tombol tugas baru, daftar riwayat, lalu Hub dan Memori project di dasar. Saat dilipat hanya rel yang tampil. |
| `web/components/report/Segmented.tsx`, `ExportMenu.tsx` | Saklar dua-tiga pilihan di baris alat (mis. Ringkasan/Temuan, Papan/Daftar) dan menu Ekspor. |
| `web/components/Settings.tsx` | Halaman Pengaturan tujuh tab; tab aktif disimpan di `?tab=`. Tautan dari halaman lain dibuat dengan `settingsPath()` di `web/lib/settings-tabs.ts`. |
| `web/components/MarkdownEditor.tsx` | Editor Markdown dua mode (Editor | Raw) untuk memori, konteks, catatan, dan aturan bot. Alatnya (saklar, penanda belum disimpan, Simpan) keluar lewat `TabTools`. `variant="box"` untuk dipakai di dalam form. TipTap dimuat belakangan, hanya saat editor dibuka. |
| `web/components/markdown/` | `RichEditor.tsx` (TipTap, menu `/`, pintasan `- [ ]`) dan `SlashMenu.tsx`. Hanya diimpor lewat `MarkdownEditor`. |
| `web/lib/markdown-doc.ts`, `markdown-blocks.ts`, `editor-view.ts` | Markdown ⇄ dokumen editor tanpa DOM, pengaman isi `isRichSafe`, daftar blok menu `/`, dan pemetaan `?view=`. Diuji `check:markdown-editor`; jalankan suite itu setiap versi TipTap dinaikkan. |
| `web/components/RelativeTime.tsx` | Pembaruan label umur; timer tidak merender ulang seluruh daftar. |
| `web/lib/tabs.ts`, `tooltip.ts` | Aturan murni `TabBar` (tujuan panah, format hitungan, warna titik) dan penempatan `Tooltip`. Diuji `check:tabs` dan `check:tooltip`. |
| `web/lib/sidebar.ts`, `task-header.ts`, `project-header.ts`, `settings-tabs.ts` | Aturan murni sidebar dan kepala halaman: isi rel, daftar tab, hitungan, tag status. Diuji `check:sidebar`, `check:task-header`, `check:project-page`, dan `check:settings-tabs`. |
| `web/lib/inbox.ts`, `active.ts`, `analytics.ts`, `palette.ts`, `report-summary.ts`, `diff-list.ts` | Aturan murni per halaman (pengelompokan, saringan, ringkasan). Tiap berkas punya suite `check:*` sendiri. |
| `web/lib/contrast.ts` | Rasio kontras WCAG. Dipakai `check:tokens` untuk menjaga warna di `web/styles.css`; jalankan suite itu setiap token berubah. |
| `web/lib/composer.ts`, `engines.ts`, `finding-presentation.ts` | Format dan aturan presentasi bersama. |

Komponen yang memiliki markup atau perilaku berbeda tidak dipaksa menjadi satu komponen dengan banyak parameter. Misalnya, baris sidebar yang padat tetap berbeda dari baris percakapan Kotak Masuk.

Saat menambah tampilan, impor helper langsung dari `lib/` dan hook dari `hooks/`. Jangan mengimpor helper dari sebuah halaman. Pertahankan key pesan, batas memo, lifecycle effect, dan kontrak callback saat memindahkan komponen; hal ini memengaruhi streaming, scroll, draft, dan state form.

## Pemeriksaan

Jalankan `bun run check:refactor` untuk typecheck penuh, build produksi, 13 pemeriksaan logika/integrasi lokal, serta dua pemeriksaan interaksi browser (fixture komponen dan alur Kanban). Browser memakai fixture `scripts/fixtures/refactor.tsx`, port acak, serta mock jaringan; tidak menggunakan data atau akun produksi.

Tes Kanban mencakup project dan tugas, filter, pilihan massal, perubahan status, serta pengiriman draf ke Kerja. Tes fixture komponen mencakup filter inbox, status baca dan balasan baru, Enter/Shift+Enter, mention bot, upload lampiran, pemilih mode, salin gambar, serta preferensi galeri setelah reload. Fixture `scripts/fixtures/guards.tsx` mencakup tab di ruang sempit, bagian yang gagal dimuat, teks yang ditempel di editor Markdown, lipat sidebar, dan tugas baru. Jalankan sendiri melalui `bun run check:refactor-ui`.

Fixture TSX juga termasuk dalam `tsconfig.json`, sehingga data uji ikut diperiksa. Build produksi hanya memakai entry point `web/`; fixture tidak dibundel ke aplikasi.

Gate ini tidak menjalankan model AI atau aplikasi desktop native. Alur backend dan integrasi desktop tidak diubah oleh refactor frontend ini.
