import type { FeedSource } from "../types";
import { loadFeeds, saveFeeds } from "./feedStore";
import { fetchFeedTitle } from "./rss";

/** Placeholder label for a freshly added feed whose real title hasn't been
 * fetched yet (or never resolves). Falls back to the raw URL if it isn't
 * parseable, matching the previous no-label behavior. */
function hostnameLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function updateFeedSubscriptions(update: (feeds: FeedSource[]) => FeedSource[]): boolean {
  const feeds = loadFeeds();
  const next = update(feeds);
  if (next === feeds) return true;
  if (!saveFeeds(next)) return false;
  window.dispatchEvent(new Event("tc-news:feeds-updated"));
  return true;
}

export function addFeedSubscription(url: string, label: string | undefined, corsProxy: string): FeedSource | null {
  const trimmedUrl = url.trim();
  if (!trimmedUrl) return null;
  const trimmedLabel = label?.trim();
  const feed: FeedSource = {
    id: crypto.randomUUID(),
    url: trimmedUrl,
    label: trimmedLabel || hostnameLabel(trimmedUrl),
    enabled: true,
    addedAt: Date.now(),
    ...(!trimmedLabel ? { autoLabel: true } : {}),
  };
  if (!updateFeedSubscriptions((feeds) => [...feeds, feed])) return null;

  if (feed.autoLabel) {
    void fetchFeedTitle(trimmedUrl, corsProxy).then((title) => {
      if (!title) return;
      updateFeedSubscriptions((feeds) => {
        const current = feeds.find((item) => item.id === feed.id);
        if (!current?.autoLabel || current.url !== trimmedUrl) return feeds;
        return feeds.map((item) => item.id === feed.id ? { ...item, label: title } : item);
      });
    }).catch(() => { /* Keep the hostname label if fetching fails. */ });
  }
  return feed;
}

export function removeFeedSubscription(id: string): boolean {
  return updateFeedSubscriptions((feeds) => feeds.filter((feed) => feed.id !== id));
}
