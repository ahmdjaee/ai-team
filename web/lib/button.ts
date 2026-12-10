export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "xs" | "sm" | "md";
export type ButtonShape = "default" | "pill";

const BASE =
  "inline-flex shrink-0 items-center justify-center gap-1.5 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:pointer-events-none disabled:opacity-40";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "border border-line-strong text-ink hover:bg-hover",
  ghost: "text-muted hover:bg-hover hover:text-ink",
  danger: "border border-tag-red-ink/40 bg-tag-red text-tag-red-ink hover:border-tag-red-ink",
};

const SIZE: Record<ButtonSize, string> = {
  xs: "h-7 px-2.5 text-xs",
  sm: "px-3 py-1.5 text-xs font-semibold",
  md: "px-3.5 py-1.5 text-sm",
};

const RADIUS: Record<ButtonSize, string> = {
  xs: "rounded-md",
  sm: "rounded-lg",
  md: "rounded-lg",
};

/**
 * Kelas tombol terpadu AI Team (dipakai oleh `<Button>` dan `<Link>` bergaya tombol).
 * Semua tombol primary memakai token `--primary` / `--on-primary` (monokrom putih di gelap, gelap di terang).
 */
export function buttonClass({
  variant = "primary",
  size = "md",
  shape = "default",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  className?: string;
} = {}): string {
  const radius = shape === "pill" ? "rounded-full" : RADIUS[size];
  const sizeClass = shape === "pill" ? "" : SIZE[size];
  return [BASE, VARIANT[variant], radius, sizeClass, className].filter(Boolean).join(" ");
}
