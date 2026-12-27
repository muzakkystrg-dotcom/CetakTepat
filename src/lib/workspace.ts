export const WORKSPACE_COOKIE_NAME = "ct_workspace_id";
export const DEFAULT_WORKSPACE_ID = "default";

const WORKSPACE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,48}$/;
const COOKIE_MAX_AGE_SECONDS = 2_592_000;

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function resolveWorkspace(request: Request): {
  workspaceId: string;
  isNew: boolean;
  applyCookie: <T extends Response>(res: T) => T;
} {
  const existing = readCookie(request.headers.get("cookie"), WORKSPACE_COOKIE_NAME);
  const valid = existing && WORKSPACE_ID_PATTERN.test(existing);
  const isNew = !valid;
  const workspaceId = valid
    ? existing
    : `ws-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const isSecure = request.url.startsWith("https://");

  function applyCookie<T extends Response>(res: T): T {
    if (!isNew) return res;
    const secureFlag = isSecure ? "; Secure" : "";
    res.headers.append(
      "Set-Cookie",
      `${WORKSPACE_COOKIE_NAME}=${encodeURIComponent(workspaceId)}; Path=/; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_SECONDS}${secureFlag}`,
    );
    return res;
  }

  return { workspaceId, isNew, applyCookie };
}
