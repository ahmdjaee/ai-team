import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Slot "alat konteks" di sisi kanan baris tab.
 *
 * Halaman yang memegang baris tab menyediakan tempatnya; isi tab mengisinya dari dalam, tanpa
 * halaman perlu tahu alat apa yang dimiliki tiap tab.
 *
 * Di halaman (pemilik baris tab):
 * ```tsx
 * const [tools, setTools] = useState<HTMLElement | null>(null);
 * <TabToolsProvider target={tools}>
 *   <TabBar … right={<div ref={setTools} className="flex items-center gap-2" />} />
 *   {isiTab}
 * </TabToolsProvider>
 * ```
 *
 * Di isi tab:
 * ```tsx
 * <TabTools>
 *   <Button …>Ekspor</Button>
 * </TabTools>
 * ```
 *
 * Tanpa provider (mis. di fixture uji), `TabTools` merender anaknya di tempat, jadi komponen isi
 * tab tetap bisa dipakai sendiri.
 */
const TabToolsContext = createContext<HTMLElement | null | undefined>(undefined);

export function TabToolsProvider({ target, children }: { target: HTMLElement | null; children: ReactNode }) {
  return <TabToolsContext.Provider value={target}>{children}</TabToolsContext.Provider>;
}

export function TabTools({ children }: { children: ReactNode }) {
  const target = useContext(TabToolsContext);
  // Tanpa provider: tampil di tempat. Dengan provider tapi slot belum terpasang: tunggu render berikutnya.
  if (target === undefined) return <>{children}</>;
  if (target === null) return null;
  return createPortal(children, target);
}
