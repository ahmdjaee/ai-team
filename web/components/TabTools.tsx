import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Alat milik tab yang terbuka (saklar tampilan, saringan, ekspor), di baris tipis tepat di bawah kepala halaman.
 *
 * Halaman memasang barisnya; isi tab mengisinya dari dalam, tanpa halaman perlu tahu alat apa yang dimiliki tiap tab.
 * Tab tanpa alat tidak punya baris ini sama sekali.
 *
 * Di halaman:
 * ```tsx
 * const [tools, setTools] = useState<HTMLElement | null>(null);
 * <TabToolsProvider target={tools}>
 *   <PageHeader … tabs={<TabBar … />} />
 *   <ToolRow slot={setTools} />
 *   {isiTab}
 * </TabToolsProvider>
 * ```
 *
 * Di isi tab: saklar dan saringan di kiri, status dan aksi di kanan (`end`).
 * ```tsx
 * <TabTools end={<ExportMenu … />}>
 *   <Segmented … />
 * </TabTools>
 * ```
 *
 * `target` boleh elemen lain, mis. kepala halaman Memori yang alatnya muat sebaris dengan judul. Tanpa provider (mis. di
 * fixture uji), `TabTools` merender isinya di tempat.
 */
const TabToolsContext = createContext<HTMLElement | null | undefined>(undefined);

export function TabToolsProvider({ target, children }: { target: HTMLElement | null; children: ReactNode }) {
  return <TabToolsContext.Provider value={target}>{children}</TabToolsContext.Provider>;
}

/** Baris alat 44 px tanpa garis. `empty:hidden`: hilang selama tab yang terbuka tidak mengisinya. */
export function ToolRow({ slot }: { slot: (element: HTMLElement | null) => void }) {
  return <div ref={slot} data-tool-row className="peer flex h-11 shrink-0 items-center gap-2 pl-6 pr-4 empty:hidden" />;
}

export function TabTools({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  const target = useContext(TabToolsContext);
  const content = (
    <>
      {children}
      {end && <div className="ml-auto flex shrink-0 items-center gap-2">{end}</div>}
    </>
  );
  // Tanpa provider: tampil di tempat. Dengan provider tapi slot belum terpasang: tunggu render berikutnya.
  if (target === undefined) return content;
  if (target === null) return null;
  return createPortal(content, target);
}
