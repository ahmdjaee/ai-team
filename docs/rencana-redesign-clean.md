# Rencana implementasi: Redesign Clean

Branch kerja: `feat/redesign-clean` (dari `main`, 29 Des 2026).
Sumber desain: `design/ai-team.figcraft`, halaman yang namanya diawali `Clean ·`.

Dokumen ini menjelaskan apa yang dikerjakan, urutannya, berkas yang disentuh, dan uji yang wajib ikut dibuat.

## Status (30 Des 2026)

- **Selesai di `feat/redesign-clean`:** Fase 1–6 (token, sidebar, kepala halaman dan tab, layar tugas, halaman lain, Pengaturan tujuh tab, editor Markdown) dan Fase 8 (uji browser, gate, README, `docs/frontend-structure.md`).
- **Belum dikerjakan di branch ini:** Fase 7 (mesin OpenCode dan Codex), yang punya branch sendiri.
- **Belum dirilis:** layanan live masih memakai `dist/` lama. Rilis: pastikan tidak ada tugas aktif, hentikan layanan, `bun run build`, lalu jalankan lagi.
- **Hasil uji:** typecheck lulus; 44 suite unit lulus; 8 dari 9 suite browser lulus. `mcp-http` butir M8d sudah gagal sejak `main` (skema `suggest_handoff` tidak lagi memakai enum). Gate `suggest`, `report`, dan `task-report` lulus. Gate `project-recap` dan `project-register` lulus di semua butir tampilan; butir yang gagal membandingkan panenan server dengan isi data, dan kode itu tidak disentuh branch ini.
- **Editor Markdown:** TipTap 3.35.3 (versi dikunci). 35 berkas memori, konteks, dan catatan yang ada saat itu semuanya lolos pengaman isi. Diuji di Chromium (28 butir, alur mengetik sampai simpan) dan di WebKitGTK sistem (muat, mengetik, menu `/`, nomor baris Raw).
- **Cara uji tampilan:** gate `gate:*` bawaannya menembak layanan live (port 4320). Untuk menguji branch, jalankan server sandbox dari worktree di luar folder bertitik, lalu set `GATE_BASE`, `PORT`, dan `DATA_DIR`.

## Cakupan

Yang masuk branch ini:

1. Token warna dan tipografi.
2. Sidebar baru (rel ikon + panel project).
3. Kepala halaman satu baris yang sama di semua halaman: judul di kiri, tab dan aksi di kanan. Semula dua baris; diubah atas permintaan pemilik 30 Des 2026.
4. Tampilan ulang semua halaman dan tab.
5. Editor Markdown dengan saklar Editor | Raw.

Yang **tidak** masuk branch ini: mesin OpenCode dan Codex. Itu pekerjaan backend yang menyentuh pagar keamanan bot, jadi dikerjakan di branch sendiri (lihat Fase 7). Tampilannya sudah disiapkan di sini supaya tinggal disambung.

## Keputusan yang sudah diambil

Semua ini hasil review desain pada 29 Des 2026.

- **Sidebar memakai rel ikon.** Rel hanya untuk hal global: ciutkan, Project baru, cari, Kotak Masuk (ikon lonceng), Sedang berjalan, Memori global, lalu Analitik, Pengaturan, dan tema di dasar.
- **Panel milik satu project.** Isinya tulisan AI TEAM ("AI" di dalam blok), pemilih project, saring bot, tugas baru, riwayat, lalu Hub dan Memori project di dasar.
- **Pemilih project tetap Select**, tetapi tampil tanpa kotak seperti judul. Isinya hanya daftar project.
- **Tugas baru memakai ikon tulis** tanpa latar, bukan tanda +. Posisinya di samping pemilih project. Saat sidebar terlipat, ikon ini pindah ke rel, tepat di bawah Project baru.
- **Sidebar tetap bisa dilipat** dengan Ctrl+B. Yang dilipat hanya panel, rel 52 px tetap.
- **Tidak ada logo hiasan** di rel. Tombol ciutkan menempati pojok kiri atas.
- **Kartu persetujuan tetap mengambang** di atas kotak chat, seperti sekarang.
- **Semua editor Markdown** memakai editor langsung-jadi dengan saklar Editor | Raw, meniru pola Source | Rich Editor di Orca.
- **Papan temuan (kanban) dipertahankan seperti sekarang.** Kolom berlatar, ikon status di kepala kolom, "Pilih semua" di kolom Terbuka, kartu dengan titik tingkat, menu titik tiga, area, dan jumlah tugas. Yang berubah hanya warna yang mengikuti token.
- **Kepala tugas tidak menampilkan label "perlu dibaca".** Status lain (dikerjakan, butuh Anda, selesai) masih tampil di desain.
- **Daftar riwayat tugas** harus mendapat ruang terbesar di sidebar.
- **Setiap ikon tanpa label** punya tooltip.

## Keputusan yang masih terbuka

Empat hal ini perlu dijawab sebelum fasenya dimulai. Rekomendasi saya ada di tiap butir.

1. **Pustaka editor Markdown (Fase 6).** Editor langsung-jadi butuh pustaka. Rekomendasi: TipTap dengan ekstensi Markdown resminya, karena itu juga yang dipakai Orca. `CLAUDE.md` melarang pustaka UI untuk dropdown, jadi penambahan ini perlu persetujuan.
2. **Palet mode gelap (Fase 1).** Desain memakai latar `#0C0C0D`, app sekarang hitam murni `#000000`. Rekomendasi: pertahankan palet gelap app, dan hanya perbaiki kontras `--faint`.
3. **ID tugas di baris sidebar (Fase 2).** Desain hanya menampilkan nama bot dan umur, tanpa `T-147`. Rekomendasi: tampilkan lagi ID di depan nama bot, karena ID dipakai untuk merujuk tugas.
4. **Indikator slot (Fase 2).** Desain tidak lagi menampilkannya di sidebar. Rekomendasi: masukkan ke tooltip Sedang berjalan ("2 bot aktif · 2 dari 5 slot") dan ke kepala halaman Sedang berjalan.

## Aturan kerja

- **Selalu buat unit test** (aturan `CLAUDE.md`). Logika baru ditaruh di `web/lib/` supaya bisa diuji tanpa browser, mengikuti pola `check-sidebar.ts` dan `check-task-header.ts`.
- **Setiap suite baru didaftarkan di dua tempat:** `scripts/lib/test-runner.ts` (`ALL_SUITES`) dan `package.json`. `check:point4` gagal kalau keduanya tidak cocok.
- **Dropdown hanya lewat `Select` dan `Combobox`**, tidak ada `<select>` bawaan.
- **Jangan `bun run build` selama layanan live berjalan**, karena UI live membaca `dist/`. Untuk memeriksa build, pakai `outDir` sementara.
- **Uji tampilan di sandbox** pada port 4331/4332 dengan data contoh, bukan data asli.
- **Setiap fase ditutup dengan** `bun run check:unit`, lalu `bun run check:all` di akhir.
- **Jangan melonggarkan** `ARTIFACT_TOOLS` dan `DENY_ALWAYS`.

## Urutan kerja

### Fase 1: Token dan dasar (kecil)

Frame acuan: `Fondasi`.

- `web/styles.css`: perbarui nilai netral mode terang sesuai koleksi variabel `Warna`. `--faint` menjadi `#696972` (terang) dan `#888892` (gelap) supaya lolos kontras AA. `--bubble-user` menjadi `#F3F3F5` / `#1C1C20`.
- Ukuran teks memakai skala kecil seperti sebelum redesign: 10–11 px untuk keterangan, 12 px untuk teks kerangka, 13–14 px untuk penekanan dan judul halaman. Rencana awal (11–16 px) dibatalkan atas permintaan pemilik pada 30 Des 2026, "font keseluruhan lebih besar … kembalikan saja agar kecil". Teks kerangka berhenti di 14 px; pengecualiannya didaftar di `web/lib/type-scale.ts` dan dijaga `check:type-scale`. Ukurannya disamakan dengan mengukur teks yang sama di app lama dan di branch ini (26 halaman, palet, panel Tanya, dialog project); yang sengaja tidak sama: judul Kotak Masuk, Sedang Berjalan, dan Analitik (dulu 18 px, sekarang 14 px seperti halaman lain) dan tombol Simpan di baris alat editor (dulu 14 px, sekarang 12 px).
- Komponen kecil baru: `web/components/Tooltip.tsx` (tanpa pustaka), dipakai rel dan semua tombol ikon.

Uji baru: `scripts/check-tokens.ts`. Membaca `styles.css`, menghitung rasio kontras `ink`, `muted`, `faint` terhadap `page`, `panel`, `raised`, `hover`, `sunken`, serta tiap pasangan `tag-*`, untuk kedua tema. Gagal kalau di bawah 4,5.

### Fase 2: Sidebar (sedang)

Frame acuan: komponen `Sidebar`, halaman `Clean · Sidebar (Opsi A–C)` (Opsi C, tooltip, terlipat).

- Pecah `web/components/Sidebar.tsx` menjadi `SidebarRail.tsx` dan `SidebarPanel.tsx`. `Sidebar.tsx` tinggal menyusun keduanya dan mengurus lebar serta geser.
- Rel selalu tampil. `RailButton` yang sudah ada dipakai ulang untuk keadaan terbuka maupun terlipat.
- Panel: tulisan AI TEAM, `Select` project varian `muted`, `BotFilterSelect` sebagai tombol ikon, tombol tugas baru, `TaskList`, lalu pil Hub dan Memori project.
- Memori project membuka `/projects/:id?tab=memory`. Saat "Semua project" dipilih, kedua pil mengikuti `targetHub` yang sudah ada.
- `web/components/SidebarIcons.tsx`: tambah ikon tulis dan ikon kisi.
- `web/components/TaskList.tsx`: baris kartu dua tingkat seperti sebelum redesign (judul, lalu nomor · kode bot berwarna · status · umur), memakai warna tema baru; titik penanda di kanan judul (butuh Anda, belum dibuka, sedang berjalan) tetap. Permintaan pemilik 30 Des 2026.
- `web/lib/sidebar.ts`: lebar bawaan tetap 292, terlipat tetap 52. Tambah fungsi murni untuk isi rel, teks tooltip, dan tujuan pil project.
- `web/App.tsx`: tidak ada perubahan perilaku Ctrl+B dan Ctrl+P.

Uji: perluas `scripts/check-sidebar.ts` untuk fungsi baru (isi rel saat terbuka dan terlipat, teks tooltip dengan jumlah, tujuan Hub dan Memori project termasuk kasus "Semua project"). Tambah skenario lipat dan tugas baru di `scripts/check-refactor-ui.ts`.

### Fase 3: Kepala halaman dan tab (sedang)

Frame acuan: `Header tugas`, `Tab tugas`, `Tab project`, dan kepala di frame 12 sampai 25.

- Komponen baru `web/components/PageHeader.tsx` (satu baris: judul kiri, tab dan aksi kanan) dan `web/components/TabBar.tsx` (pil dengan `role="tablist"`).
- Dipakai oleh `TaskDetail.tsx`, `ProjectPage.tsx`, `InboxPage.tsx`, `ActivePage.tsx`, `AnalyticsPage.tsx`, `Memory.tsx`, dan `Settings.tsx`.
- Alat per tab ada di baris alat (`ToolRow`) di bawah kepala halaman, yang hilang kalau tab tidak punya alat: Ringkasan | Temuan dan Ekspor di Laporan, Unified | Split di Diff, Ambil alih di Live, saklar Editor | Raw di Catatan.
- `Settings.tsx` dipecah menjadi tujuh tab lewat `?tab=`: Akun AI, Bot, Peran dan prompt, Guardrail, Playbook, Notifikasi, Penyimpanan.
- `web/lib/task-header.ts` dan `web/lib/paths.ts` disesuaikan.

Uji: perbarui `scripts/check-task-header.ts`. Tambah uji untuk daftar tab Pengaturan dan pemetaan `?tab=` yang tidak dikenal ke tab bawaan. Perbarui pemilih di `check-refactor-ui.ts` dan `check-kanban.ts`.

### Fase 4: Layar tugas (besar)

Frame acuan: 01 sampai 11b di `Clean · Layar Tugas`.

- `TaskThread.tsx` dan `thread/ThreadMessages.tsx`: kolom baca 720 px, gelembung pesan, baris aktivitas tanpa kotak, baris temuan bergaris tipis.
- `ChatComposer.tsx` dan `composer/BotSelectors.tsx`: satu baris kontrol. URL uji menjadi chip. Petunjuk tombol dan pemakaian konteks pindah ke baris kecil di bawah kotak.
- `EnginePicker.tsx`: daftar dikelompokkan per mesin lewat `Combobox`, mesin tanpa akun menampilkan "Tambah akun".
- `Cards.tsx`: kartu persetujuan dan pertanyaan tetap di blok mengambang `pendingDecisions`, hanya gayanya yang dirapikan. Label tombol tetap Izinkan, Izinkan & ingat, Tolak.
- `TaskReport.tsx`, `report/*`: laporan di kolom baca.
- `FindingBoard.tsx`: susunan dan perilakunya tidak diubah. Cukup pastikan warnanya memakai token baru.
- `Diff.tsx`, `diff/*`, `LiveView.tsx`, `Attachments.tsx`, `AskPanel.tsx`, `CommandPalette.tsx`, `NewTaskChat.tsx`: tampilan ulang tanpa perubahan perilaku.

Uji: logika format baru masuk `web/lib/` dengan ujinya (misalnya baris petunjuk dan pemakaian di composer). Suite yang sudah ada harus tetap lulus: `thread-items`, `thread-scroll`, `text-quote`, `escape-stop`, `approvals`, `finding-board`, `diff`, `clipboard`.

### Fase 5: Halaman lain (sedang)

Frame acuan: 12 sampai 27 di `Clean · Layar Halaman`.

- `InboxPage.tsx` dan `ConversationRow.tsx`: baris bergaris tipis, dikelompokkan per hari. Tab Semua, Belum dibaca, Butuh Anda.
- `ActivePage.tsx`, `AnalyticsPage.tsx`: tanpa kartu, angka dan tabel bergaris tipis.
- `ProjectPage.tsx`, `ProjectReport.tsx`, dan bagian setelan project: tabel tugas, form satu kolom.
- Bagian Pengaturan: `AccountsSection.tsx`, `BotSettings.tsx` (kolom Mesin menjadi `Select`), `CustomRolesSection.tsx`, `GuardrailsSection.tsx`, `PlaybooksSection.tsx`, `StorageSection.tsx`.
- Dialog: `NewProjectDialog.tsx`, `LoginDialog.tsx`, `GatewayDialog.tsx`, `SessionCaptureDialog.tsx`.

Uji: fungsi pengelompokan per hari untuk Kotak Masuk dengan ujinya di `scripts/check-inbox.tsx`. Suite `inbox`, `notifications`, `accounts`, `usage` harus tetap lulus.

### Fase 6: Editor Markdown (besar, menunggu keputusan 1)

Frame acuan: 15, 15b, 15c, 16a, 16b, 09b, dan 21.

- `web/components/MarkdownEditor.tsx` ditulis ulang. Kontraknya tetap (`value`, `onSave`, `onDraft`), dan `view` berubah dari `write | preview` menjadi `editor | raw`. Nilai lama di URL dipetakan supaya tautan lama tidak rusak.
- Mode Editor: blok langsung jadi, menu `/` (paragraf, judul, daftar butir, bernomor, centang, kutipan, blok kode, tabel).
- Mode Raw: sumber Markdown apa adanya.
- Dipakai di `Memory.tsx`, `ProjectPage.tsx` (Konteks dan Memori), `TaskNotes.tsx`, dan kotak "Aturan tambahan per bot" di `CustomRolesSection.tsx`.
- **Pengaman isi.** Kalau sebuah dokumen tidak bisa dibaca lalu ditulis ulang tanpa berubah, editor membukanya di mode Raw dan tidak menyimpan ulang otomatis. Ini penting untuk Memori project, karena bagian "Catatan tim" ditulis kurator.

Uji baru: `scripts/check-markdown-editor.ts`. Bolak-balik Markdown → editor → Markdown untuk berkas contoh (judul, daftar bersarang, daftar centang, tabel, blok kode, kode sebaris, tautan) harus menghasilkan teks yang sama. Uji pemetaan `view` lama, dan uji pengaman isi di atas. Periksa juga di jendela desktop (WebKitGTK), karena perilaku tempel dan fokusnya berbeda dari Chromium.

### Fase 7: Mesin OpenCode dan Codex (branch sendiri)

Dikerjakan setelah branch ini, di `feat/engines-opencode-codex`. Urutan yang disarankan: OpenCode dulu, lalu Codex.

- `server/types.ts`: tambah nilai `EngineId` dan `ProviderId`. Sekitar 45 berkas menyebut keduanya.
- `/var/www/ai-agent-auth`: penyedia baru untuk login, logout, pemeriksaan, dan daftar model. App memakai folder login sendiri, terpisah dari CLI di terminal.
- OpenCode: `opencode acp` memakai protokol yang sama dengan `AcpTaskRunner`, jadi runner digeneralkan dengan peluncur per mesin.
- Codex: CLI tidak punya mode ACP. Pilihannya runner baru di atas `codex app-server` (masih eksperimental) atau adaptor.
- **Pagar keamanan.** Gemini dinilai lewat hook Antigravity. Kedua CLI baru tidak punya hook itu, jadi penilaian perintah, mode Hanya baca, serta `ARTIFACT_TOOLS` dan `DENY_ALWAYS` harus ditegakkan dengan cara lain per mesin, dan diuji di `check:roles`, `check:runner`, dan `check:acp`.
- UI sudah siap dari fase 4 dan 5: baris akun, `Select` Mesin, dan pemilih model.

Yang perlu diputuskan saat itu: cara login Codex (ChatGPT, kunci API, atau keduanya).

### Fase 8: Penutup

- `bun run check:all` (termasuk suite browser).
- Periksa semua halaman di sandbox dalam mode terang dan gelap, dan di jendela desktop.
- Perbarui `docs/frontend-structure.md` (komponen baru: `PageHeader`, `TabBar`, `Tooltip`, `SidebarRail`, `SidebarPanel`) dan `CLAUDE.md` bila ada aturan UI baru yang perlu dijaga.
- Hapus kelas dan komponen yang tidak terpakai lagi.

## Urutan dan ketergantungan

- Fase 1 → 2 → 3 harus berurutan, karena semua halaman bergantung pada token, sidebar, dan kepala halaman.
- Fase 4 dan 5 bisa dikerjakan bergantian per halaman setelah fase 3.
- Fase 6 berdiri sendiri dan bisa menyusul kapan saja setelah keputusan pustaka.
- Fase 7 tidak bergantung pada fase 6.

Setiap fase bisa di-commit dan diperiksa sendiri, jadi app tetap bisa dipakai di antara fase.

## Risiko

- **Uji browser terikat pada struktur lama.** `check-refactor-ui` dan `check-kanban` memilih elemen lewat peran dan nama. Nama aksesibel dipertahankan sebisanya, dan yang berubah diperbarui di fase yang sama.
- **Editor Markdown bisa mengubah isi tanpa sengaja.** Ditangani dengan uji bolak-balik dan pengaman mode Raw di Fase 6.
- **Lebar konten berkurang.** Sidebar tetap 292 px, tetapi kolom baca dibatasi 720 px. Layar sempit perlu diperiksa, terutama saat panel Tanya terbuka.
- **Perubahan besar di `TaskThread.tsx`** (1006 baris) rawan merusak streaming dan gulir. Kunci pesan, batas memo, dan efek daur hidup tidak diubah, sesuai catatan di `docs/frontend-structure.md`.
