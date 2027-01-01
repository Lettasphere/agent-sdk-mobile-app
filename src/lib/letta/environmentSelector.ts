/**
 * Resolve a stored environment selector to a live computer lease.
 *
 * The shared type (@angus/letta-client-core env/selector.ts) allows a selector
 * as a string, {name}, {id}, {deviceId}, {connectionId}, or the preferred
 * {deviceId, connectionId, name}. Only the last two object forms used to be
 * resolved; anything else fell through to "no computer", the SDK provisioned a
 * sandbox this organisation forbids, and the 403 surfaced as "Can't reach Letta
 * Cloud" (30 Dec, on device). Every form resolves here, with one matching policy:
 *
 * - an exact (case-insensitive) name match wins before any normalized comparison;
 * - among rows for one device (the listing can carry duplicates), an online row
 *   with a live lease is preferred over an offline one;
 * - a name that matches more than one device is ambiguous and refused — across
 *   all rows, online or not — never guessed;
 * - a cloud dedupe suffix ("-8") on a stored display name is tolerated only as a
 *   fallback when no exact name exists (Uncia, review 4987).
 *
 * Nothing is persisted: the caller resolves on every attach (it already lists
 * computers), so no write-back can race a user pick or damage a stored
 * credential (Uncia, review 4982).
 */
import type { ComputerSelectorField } from "@angus/letta-client-core";
import type { ComputerSummary } from "./api";

export type ResolvedEnvironment =
  | { kind: "computer"; connectionId: string; deviceId: string; name: string }
  | { kind: "sandbox" }
  | { kind: "unavailable"; reason: "offline" | "unknown" | "ambiguous"; detail: string };

export function describeSelector(raw: ComputerSelectorField | null | undefined): string {
  if (raw == null) return "the cloud sandbox";
  if (typeof raw === "string") return `"${raw}"`;
  if ("name" in raw && raw.name) return `"${raw.name}"`;
  if ("deviceId" in raw) return `device ${String(raw.deviceId).slice(0, 8)}`;
  if ("id" in raw) return `computer ${String(raw.id).slice(0, 8)}`;
  if ("connectionId" in raw) return `lease ${String(raw.connectionId).slice(0, 8)}`;
  return "the saved environment";
}

/** Exact display-name comparison. */
const exactName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The cloud dedupes connection names with a numeric suffix ("Dark-Bow-String-64-8"),
 *  and a legacy selector was saved as the display name at the time. The fallback is
 *  ONE-DIRECTIONAL (Uncia 4988): only the STORED name's trailing "-<digits>" groups are
 *  stripped, and only an exact match on a stripped form counts. A stored name is never
 *  re-routed to a machine that merely shares its base ("MacBook-Air-2024" never resolves
 *  to a listed "MacBook-Air-2025"). */
/** Exactly ONE trailing "-<digits>" group is stripped — the cloud's dedupe suffix.
 *  Never repeatedly: stripping "MacBook-Air-2024-8" down to "macbook-air" would re-route
 *  a stored name to any machine that merely shares its base (Uncia 4991). */
function strippedForms(stored: string): string[] {
  const key = stored.trim().toLowerCase();
  return /-\d+$/.test(key) ? [key.replace(/-\d+$/, "")] : [];
}

/** A desktop-manager-style id ("desktop:<x>") names its subject after the scheme. */
function unscheme(id: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:(.+)$/i.exec(id.trim());
  return m ? m[1] : null;
}

type Pick = ComputerSummary | "ambiguous" | undefined;

/** One device's rows: prefer an online row with a live lease. Rows for more than
 *  one device are ambiguous. */
function pickRow(rows: readonly ComputerSummary[]): Pick {
  if (rows.length === 0) return undefined;
  const devices = new Set(rows.map((r) => r.deviceId));
  if (devices.size > 1) return "ambiguous";
  return rows.find((r) => r.connectionId && r.status === "online") ?? rows[0];
}

function byName(name: string, computers: readonly ComputerSummary[]): Pick {
  const exact = pickRow(computers.filter((c) => exactName(c.name, name)));
  if (exact === "ambiguous" || exact !== undefined) return exact;
  for (const form of strippedForms(name)) {
    const hit = pickRow(computers.filter((c) => exactName(c.name, form)));
    if (hit === "ambiguous" || hit !== undefined) return hit;
  }
  return undefined;
}

/** A lease comparison that also accepts a scheme-prefixed form ("desktop:<lease>"). */
const leaseIs = (c: ComputerSummary, lease: string): boolean => {
  const bare = unscheme(lease);
  return c.connectionId === lease || (bare !== null && c.connectionId === bare);
};

const offlineDetail = (row: ComputerSummary): string =>
  `Environment offline: ${row.name} has no live connection. Pick another environment for this conversation.`;

function lease(row: ComputerSummary): ResolvedEnvironment {
  return { kind: "computer", connectionId: row.connectionId as string, deviceId: row.deviceId, name: row.name };
}

function judged(row: Pick, what: string): ResolvedEnvironment {
  if (row === "ambiguous") {
    return { kind: "unavailable", reason: "ambiguous", detail: `${what} matches more than one computer. Pick the environment for this conversation.` };
  }
  if (!row) {
    return { kind: "unavailable", reason: "unknown", detail: `${what} isn't in your computer list. Pick another environment for this conversation.` };
  }
  if (!row.connectionId || row.status !== "online") {
    return { kind: "unavailable", reason: "offline", detail: offlineDetail(row) };
  }
  return lease(row);
}

export function resolveEnvironmentSelector(
  raw: ComputerSelectorField | null | undefined,
  computers: readonly ComputerSummary[],
): ResolvedEnvironment {
  if (raw == null) return { kind: "sandbox" };

  if (typeof raw === "object") {
    const what = describeSelector(raw);
    let row: Pick;
    if ("deviceId" in raw) {
      const id = String(raw.deviceId);
      const bare = unscheme(id);
      row = pickRow(computers.filter((c) => c.deviceId === id || (bare !== null && (c.deviceId === bare || c.connectionId === bare))));
    } else if ("id" in raw) {
      // The shared type's {id} is the environment record id (SDK: environmentId), not the device id.
      row = pickRow(computers.filter((c) => c.id === raw.id));
    } else if ("connectionId" in raw) {
      const leaseId = typeof raw.connectionId === "string" ? raw.connectionId : "";
      const byLease = leaseId ? pickRow(computers.filter((c) => leaseIs(c, leaseId))) : undefined;
      row = byLease === "ambiguous" || byLease !== undefined ? byLease : raw.name ? byName(raw.name, computers) : undefined;
    } else if ("name" in raw) {
      row = byName(raw.name, computers);
    } else {
      row = undefined;
    }
    // A {deviceId} form may also carry the display name: when the id matches no row
    // (a desktop-manager id, a retired device), the name is the honest second chance.
    if (row === undefined && "deviceId" in raw && "name" in raw && typeof raw.name === "string" && raw.name) {
      row = byName(raw.name, computers);
    }
    if (row === undefined && !("id" in raw)) {
      // The list as this device sees it, so an unresolvable selector can be
      // diagnosed from the log instead of theorised about (30 Dec).
      console.log(
        `[ENV] unresolved ${JSON.stringify(raw)} against: ${computers.map((c) => `${c.name}(${c.status}${c.connectionId ? "" : ",no-lease"})`).join(", ") || "an empty list"}`,
      );
    }
    return judged(row, what);
  }

  // Legacy string: a lease, a device id (or scheme-prefixed id), then a name.
  const s = raw as string;
  const bare = unscheme(s);
  const byLease = pickRow(computers.filter((c) => leaseIs(c, s)));
  const byDevice = byLease === undefined ? pickRow(computers.filter((c) => c.deviceId === s || (bare !== null && c.deviceId === bare))) : byLease;
  const row = byDevice === "ambiguous" || byDevice !== undefined ? byDevice : byName(s, computers);
  if (row === undefined) {
    console.log(
      `[ENV] unresolved "${s}" against: ${computers.map((c) => `${c.name}(${c.status}${c.connectionId ? "" : ",no-lease"})`).join(", ") || "an empty list"}`,
    );
  }
  return judged(row, `"${s}"`);
}

export type EnvironmentFailure = "auth" | "network" | "environment" | "unknown";

/** What kind of thing went wrong, so the UI can say it plainly instead of "check your connection". */
export function classifyEnvironmentError(message: string): Exclude<EnvironmentFailure, "auth"> {
  // The lookup itself failed: a connectivity problem that merely talks about environments.
  if (/couldn't reach the environment list/i.test(message)) return "network";
  if (/cloud computers are disabled|sandbox/i.test(message)) return "environment";
  if (/environment offline|isn't a computer|isn't in your computer list|matches more than one|no live connection|pick (the |another )?environment/i.test(message)) return "environment";
  if (/network|fetch|timeout|timed out|econn|socket|unreachable|couldn't reach/i.test(message)) return "network";
  return "unknown";
}
