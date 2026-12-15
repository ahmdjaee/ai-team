import { ROLE_SHORT, type RoleId } from "../api.ts";
import { ROLE_CODE } from "../lib/sidebar.ts";
import { ROLE_TONE } from "../lib/role-presentation.ts";

export function RoleLabel({ role, full = false, badge = false, className = "" }: {
  role: RoleId;
  full?: boolean;
  badge?: boolean;
  className?: string;
}) {
  const tone = ROLE_TONE[role];
  return (
    <span
      title={ROLE_SHORT[role]}
      className={`shrink-0 font-medium ${tone.ink} ${badge ? `rounded px-1.5 py-0.5 ${tone.surface}` : ""} ${className}`}
    >
      {full ? ROLE_SHORT[role] : ROLE_CODE[role]}
    </span>
  );
}
