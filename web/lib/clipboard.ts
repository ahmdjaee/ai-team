/**
 * Pembantu clipboard gambar untuk chat & bukti (bekerja di browser biasa maupun Tauri/WebKitGTK Linux).
 * - WebKitGTK di Linux sering tidak mengisi `clipboardData.files` (atau menelan `Ctrl+V` sama sekali
 *   saat clipboard hanya berisi gambar). Modul ini menggabungkan `files`, `items`, Async Clipboard API,
 *   dan jembatan native Tauri (`wl-paste`/`xclip`).
 */
import { isDesktop, readNativeClipboardImage, writeNativeClipboardImage } from "../desktop.ts";

export type ClipboardLike = {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind?: string; type?: string; getAsFile?: () => File | null }> | null;
  getData?: (format: string) => string;
};

/** Ambil semua berkas dari event paste (`files` lebih dulu, cadangan `items` untuk WebKit/Safari). */
export function extractClipboardFiles(data: ClipboardLike | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  if (data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i += 1) {
      const file = data.files[i];
      if (file) files.push(file);
    }
    return files;
  }
  if (data.items && data.items.length > 0) {
    for (let i = 0; i < data.items.length; i += 1) {
      const item = data.items[i];
      if (item?.kind !== "file" || typeof item.getAsFile !== "function") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/**
 * True bila event paste tidak membawa berkas maupun teks biasa — tanda khas WebKitGTK Linux
 * saat menempel gambar dari clipboard ke `<textarea>`.
 */
export function shouldFallbackToNativePaste(data: ClipboardLike | null | undefined): boolean {
  if (!data) return true;
  if (extractClipboardFiles(data).length > 0) return false;
  const plain = typeof data.getData === "function" ? data.getData("text/plain") : "";
  return plain.length === 0;
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Baca gambar dari clipboard sistem (Tauri native dulu di desktop, lalu Async Clipboard API). */
export async function readImageFromClipboard(): Promise<File | null> {
  if (isDesktop) {
    const native = await readNativeClipboardImage();
    if (native) {
      const bytes = base64ToBytes(native.dataBase64);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new File([copy], native.name || "image.png", { type: native.mime || "image/png" });
    }
  }

  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.read === "function") {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const mime = item.types.find((type) => type.startsWith("image/"));
        if (!mime) continue;
        const blob = await item.getType(mime);
        const ext = mime.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
        return new File([blob], `image.${ext === "jpeg" ? "jpg" : ext}`, { type: mime });
      }
    } catch {
      // Izin clipboard bisa ditolak atau tidak tersedia; abaikan diam-diam.
    }
  }
  return null;
}

async function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((out) => resolve(out ?? blob), "image/png");
    });
  } finally {
    bitmap.close();
  }
}

/** Salin gambar dari URL (lampiran chat / bukti report) ke clipboard sistem. */
export async function copyImageFromUrl(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    if (!response.ok) return false;
    const raw = await response.blob();
    const png = await blobToPng(raw);
    if (isDesktop) {
      const bytes = new Uint8Array(await png.arrayBuffer());
      if (await writeNativeClipboardImage(bytesToBase64(bytes), png.type || "image/png")) return true;
    }
    if (typeof navigator !== "undefined" && typeof navigator.clipboard?.write === "function" && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ [png.type || "image/png"]: png })]);
      return true;
    }
    return false;
  } catch (error) {
    console.warn("Salin gambar gagal:", error);
    return false;
  }
}
