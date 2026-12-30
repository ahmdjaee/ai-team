import type { StoredEvent } from "../api.ts";

/** Aksi browser terakhir dari thread — ringan dan dipisah dari LiveView agar tab Live bisa di-lazy-load. */
export function lastBrowserAction(events: StoredEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.type === "tool" && event.name.startsWith("mcp__browser__")) {
      const name = event.name.replace("mcp__browser__", "browser.");
      const input = JSON.stringify(event.input);
      return `${name} ${input === "{}" ? "" : input}`.trim();
    }
  }
  return undefined;
}
