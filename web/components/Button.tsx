import type { ButtonHTMLAttributes } from "react";
import { buttonClass, type ButtonShape, type ButtonSize, type ButtonVariant } from "../lib/button.ts";

export { buttonClass, type ButtonShape, type ButtonSize, type ButtonVariant } from "../lib/button.ts";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
};

/**
 * Komponen tombol bersama di seluruh AI Team agar warna primary (monokrom putih/gelap),
 * ukuran, fokus keyboard, dan keadaan disabled selalu konsisten.
 */
export function Button({
  variant = "primary",
  size = "md",
  shape = "default",
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return <button type={type} className={buttonClass({ variant, size, shape, className })} {...props} />;
}
