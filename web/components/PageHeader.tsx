import type { ReactNode } from "react";

/**
 * Baris kepala halaman (56 px): judul di kiri, aksi di kanan. Dipasang paling atas di setiap halaman, biasanya diikuti
 * `TabBar`. Baris ini sengaja tanpa garis bawah; garisnya milik `TabBar`.
 *
 * ```tsx
 * <PageHeader
 *   breadcrumb={<Link to={projectPath(project.id)}>{project.name}</Link>}
 *   title={task.title}
 *   meta={<span className="text-xs text-faint">T-147</span>}
 *   actions={<Button size="xs" variant="ghost">Tanya</Button>}
 * />
 * ```
 *
 * - `title` berupa teks terpotong dengan elipsis kalau sempit, dan teks penuhnya muncul saat disorot. Kalau berupa elemen
 *   (kolom ganti nama, pemilih project), pemotongannya diurus elemen itu sendiri.
 * - `meta` dan `actions` tidak ikut menyusut, jadi isinya harus pendek.
 */
export function PageHeader({
  title,
  breadcrumb,
  meta,
  actions,
}: {
  title: ReactNode;
  /** Induk halaman, tampil redup sebelum judul dan dipisah "/". */
  breadcrumb?: ReactNode;
  /** Keterangan kecil setelah judul, mis. status atau path. */
  meta?: ReactNode;
  /** Tombol dan keterangan di ujung kanan. */
  actions?: ReactNode;
}) {
  const plain = typeof title === "string";
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 pl-6 pr-4">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {breadcrumb && (
          <>
            <span className="min-w-0 max-w-48 shrink-[2] truncate text-[13px] text-muted">{breadcrumb}</span>
            <span aria-hidden="true" className="shrink-0 text-[13px] text-faint">
              /
            </span>
          </>
        )}
        <h1
          title={plain ? title : undefined}
          className={`min-w-0 text-[15px] font-semibold leading-[22px] text-ink ${plain ? "truncate" : "flex items-center"}`}
        >
          {title}
        </h1>
        {meta && <div className="flex shrink-0 items-center gap-2 text-xs text-faint">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
