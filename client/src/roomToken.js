// If this browser created a room, we remember a token for it so that if the
// host's tab closes/refreshes and they come back with the same code, the
// server recognizes them and hands host privileges (movie upload) back —
// instead of silently treating them as a regular guest.
const PREFIX = "movieNight:hostToken:";

export function saveHostToken(code, token) {
  if (!code || !token) return;
  try {
    localStorage.setItem(PREFIX + code, token);
  } catch {
    // localStorage can be unavailable (private mode, etc.) — non-fatal.
  }
}

export function getHostToken(code) {
  try {
    return localStorage.getItem(PREFIX + (code || "").toUpperCase()) || null;
  } catch {
    return null;
  }
}

export function clearHostToken(code) {
  try {
    localStorage.removeItem(PREFIX + code);
  } catch {
    // ignore
  }
}
