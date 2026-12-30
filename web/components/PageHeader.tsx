import type { ReactNode } from "react";

/**
 * Baris kepala halaman (52 px): judul di kiri, lalu tab dan aksi di kanan, semuanya sebaris. Dipasang paling atas di
 * setiap halaman. Garis bawahnya setinggi garis puncak panel dan garis pertama di rel sidebar; jangan diberi baris lain di
 * atasnya. Alat milik tab yang terbuka tidak ditaruh di sini, tetapi di `ToolRow` (`TabTools.tsx`).
 *
 * ```tsx
 * <PageHeader
 *   breadcrumb={<Link to={projectPath(project.id)}>{project.name}</Link>}
 *   title={task.title}
 *   meta={<span className="text-[11px] text-faint">T-147</span>}
 *   tabs={<TabBar ariaLabel="Tampilan tugas" tabs={…} value={tab} onChange={setTab} />}
 *   actions={<Button size="xs" variant="ghost">Tanya</Button>}
 * />
 * ```
 *
 * - `title` berupa teks terpotong dengan elipsis kalau sempit, dan teks penuhnya muncul saat disorot. Kalau berupa elemen
 *   (kolom ganti nama, pemilih project), pemotongannya diurus elemen itu sendiri.
 * - `meta` dan `actions` tidak ikut menyusut, jadi isinya harus pendek. Keterangan yang boleh hilang di ruang sempit
 *   disembunyikan lewat kueri wadah (`hidden @5xl:inline`), karena lebar baris ini berubah saat panel Tanya dibuka.
 * - Saat sempit induk disembunyikan supaya judul tetap terbaca, lalu judul menyusut, baru tab diganti dropdown.
 */
export function PageHeader({
  title,
  breadcrumb,
  meta,
  tabs,
  actions,
}: {
  title: ReactNode;
  /** Induk halaman, tampil redup sebelum judul dan dipisah "/". */
  breadcrumb?: ReactNode;
  /** Keterangan kecil setelah judul, mis. status atau path. */
  meta?: ReactNode;
  /** `TabBar` halaman ini, di sebelah kiri aksi. */
  tabs?: ReactNode;
  /** Tombol dan keterangan di ujung kanan. */
  actions?: ReactNode;
}) {
  const plain = typeof title === "string";
  return (
    <header className="@container flex h-13 shrink-0 items-center gap-3 border-b border-line pl-6 pr-4">
      {/* Rata garis dasar, bukan tengah: ukuran huruf induk, judul, dan keterangan berbeda. */}
      <div className="flex min-w-0 flex-1 items-baseline @sm:min-w-32 gap-2.5 overflow-hidden">
        {breadcrumb && (
          <>
            <span className="hidden max-w-40 shrink-0 truncate text-xs text-muted @4xl:block">{breadcrumb}</span>
            <span aria-hidden="true" className="hidden shrink-0 text-xs text-faint @4xl:block">
              /
            </span>
          </>
        )}
        <h1
          title={plain ? title : undefined}
          className={`min-w-0 font-semibold leading-[22px] text-ink ${breadcrumb ? "text-[13px]" : "text-sm"} ${plain ? "truncate" : "flex items-baseline"}`}
        >
          {title}
        </h1>
        {meta && <div className="flex shrink-0 items-baseline gap-2 text-[11px] text-faint">{meta}</div>}
      </div>
      {tabs}
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
