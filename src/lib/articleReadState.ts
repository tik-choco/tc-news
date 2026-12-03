import { safeSetItem } from "./safeStorage";

const KEY = "tc-news:read-articles";

export function loadReadArticles(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(stored)) return new Set(stored.filter((key) => typeof key === "string"));
  } catch { /* Treat unavailable history as unread. */ }
  return new Set();
}

export function setArticleRead(key: string, read: boolean): boolean {
  const keys = loadReadArticles();
  if (keys.has(key) === read) return true;
  if (read) keys.add(key);
  else keys.delete(key);
  return safeSetItem(KEY, JSON.stringify([...keys].slice(-1000)));
}
