import type { RoleId } from "../api.ts";
import { roleCodeOf, roleShortOf, roleToneOf } from "../lib/role-presentation.ts";

export function RoleLabel({ role, full = false, badge = false, className = "" }: {
  role: RoleId;
  full?: boolean;
  badge?: boolean;
  className?: string;
}) {
  const tone = roleToneOf(role);
  const label = roleShortOf(role);
  return (
    <span
      title={label}
      className={`shrink-0 font-medium ${tone.ink} ${badge ? `rounded px-1.5 py-0.5 ${tone.surface}` : ""} ${className}`}
    >
      {full ? label : roleCodeOf(role)}
    </span>
  );
}
