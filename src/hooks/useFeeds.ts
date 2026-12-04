// Feed subscription management + polling. Owns the feeds/items localStorage
// round-trip so views just consume state.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { AppSettings, FeedItem, FeedSource } from "../types";
import { fetchFeedItems } from "../lib/rss";
import { classifyFeedItems } from "../lib/feedClassify";
import { loadFeedItems, loadFeeds, mergeFeedItems, saveFeedItems, saveFeeds } from "../lib/feedStore";
import { addFeedSubscription, removeFeedSubscription, updateFeedSubscriptions } from "../lib/feedSubscriptions";
import { subscribeKvHydrated } from "../lib/kvStore";

export const STARTER_FEEDS = [
  { labels: { ja: "NHKニュース", en: "NHK News", zh: "NHK 新闻" }, url: "https://www.nhk.or.jp/rss/news/cat0.xml" },
  { labels: { ja: "BBCニュース", en: "BBC News", zh: "BBC 新闻" }, url: "https://feeds.bbci.co.uk/news/rss.xml" },
  { labels: { ja: "ガーディアン", en: "The Guardian", zh: "卫报" }, url: "https://www.theguardian.com/world/rss" },
];

type StarterFeed = Pick<FeedSource, "url" | "label">;

export function useFeeds(settings: AppSettings): {
  feeds: FeedSource[];
  addFeed(url: string, label?: string): void;
  addStarterFeeds(sources: StarterFeed[]): boolean;
  removeFeed(id: string): void;
  toggleFeed(id: string): void;
  updateFeed(id: string, patch: { url?: string; label?: string }): void;
  items: FeedItem[];
  refreshing: boolean;
  refreshAll(): Promise<FeedItem[]>;
  lastRefreshedAt: number | null;
  errors: Record<string, string>;
} {
  const [feeds, setFeeds] = useState<FeedSource[]>(() => loadFeeds());
  const [items, setItems] = useState<FeedItem[]>(() => loadFeedItems());
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Refs mirror state so refreshAll always sees the latest values without
  // needing to be recreated (and re-triggering the interval effect) on
  // every feeds/items change.
  const feedsRef = useRef(feeds);
  feedsRef.current = feeds;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const refreshingRef = useRef(false);
  const corsProxyRef = useRef(settings.corsProxy);
  corsProxyRef.current = settings.corsProxy;
  // Guards classification so only one batch is ever in flight; a refresh
  // that lands mid-classification just skips it, and the next refresh picks
  // up whatever is still unclassified.
  const classifyingRef = useRef(false);

  const refreshAll = useCallback(async (): Promise<FeedItem[]> => {
    if (refreshingRef.current) return [];
    refreshingRef.current = true;
    setRefreshing(true);

    const targets = feedsRef.current.filter((feed) => feed.enabled);
    const results = await Promise.allSettled(
      targets.map((f) => fetchFeedItems(f, corsProxyRef.current)),
    );

    const existingIds = new Set(itemsRef.current.map((i) => i.id));
    const incoming: FeedItem[] = [];
    const nextErrors: Record<string, string> = {};

    results.forEach((result, idx) => {
      const feed = targets[idx];
      if (result.status === "fulfilled") {
        incoming.push(...result.value);
      } else {
        const reason = result.reason;
        nextErrors[feed.id] = reason instanceof Error ? reason.message : String(reason);
      }
    });

    const newItems = incoming.filter((i) => !existingIds.has(i.id));
    const merged = mergeFeedItems(itemsRef.current, incoming);
    saveFeedItems(merged);
    const persisted = loadFeedItems();

    setItems(persisted);
    setErrors(nextErrors);
    setLastRefreshedAt(Date.now());
    refreshingRef.current = false;
    setRefreshing(false);

    // Fire-and-forget best-effort categorization of whatever is still
    // uncategorized, one batched call per refresh. Applied onto the current
    // items ref (not the `persisted` snapshot above) since items may have
    // changed by the time the LLM call resolves.
    const unclassified = persisted.filter((i) => !i.category);
    if (unclassified.length > 0 && !classifyingRef.current) {
      classifyingRef.current = true;
      void (async () => {
        try {
          const map = await classifyFeedItems(unclassified, "");
          if (map.size === 0) return;
          const withCategories = itemsRef.current.map((item) => {
            const category = map.get(item.id);
            return category ? { ...item, category } : item;
          });
          saveFeedItems(withCategories);
          setItems(loadFeedItems());
        } finally {
          classifyingRef.current = false;
        }
      })();
    }

    return newItems;
  }, []);

  // Refresh once on mount.
  useEffect(() => {
    refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `items` was seeded from loadFeedItems() before the mist KV finished
  // hydrating (lib/kvStore.ts) — pre-hydration reads fall back to
  // localStorage, which is empty once a previous session has migrated its
  // data into the KV. Re-read once hydration replaces that fallback so
  // history from earlier sessions actually shows up.
  useEffect(() => subscribeKvHydrated(() => setItems(loadFeedItems())), []);

  // Subscription changes can come from the UI, shared articles, or MCP.
  useEffect(() => {
    function handleFeedsUpdated() {
      feedsRef.current = loadFeeds();
      setFeeds(feedsRef.current);
    }
    window.addEventListener("tc-news:feeds-updated", handleFeedsUpdated);
    return () => window.removeEventListener("tc-news:feeds-updated", handleFeedsUpdated);
  }, []);

  // Periodic refresh when enabled.
  useEffect(() => {
    if (!settings.refreshIntervalMin || settings.refreshIntervalMin <= 0) return;
    const ms = settings.refreshIntervalMin * 60 * 1000;
    const timer = setInterval(() => {
      refreshAll();
    }, ms);
    return () => clearInterval(timer);
  }, [settings.refreshIntervalMin, refreshAll]);

  const addFeed = useCallback((url: string, label?: string) => {
    addFeedSubscription(url, label, corsProxyRef.current);
  }, []);

  const addStarterFeeds = useCallback((sources: StarterFeed[]) => {
    if (feedsRef.current.length > 0 || loadFeeds().length > 0 || refreshingRef.current) return false;
    const addedAt = Date.now();
    const next = sources.map((source) => ({
      ...source,
      id: crypto.randomUUID(),
      enabled: true,
      addedAt,
    }));
    if (!saveFeeds(next)) return false;
    feedsRef.current = next;
    setFeeds(next);
    void refreshAll();
    return true;
  }, [refreshAll]);

  const toggleFeed = useCallback((id: string) => {
    updateFeedSubscriptions((feeds) =>
      feeds.map((feed) => feed.id === id ? { ...feed, enabled: !feed.enabled } : feed),
    );
  }, []);

  // Previously collected articles keep their original feed ID.
  const updateFeed = useCallback((id: string, patch: { url?: string; label?: string }) => {
    updateFeedSubscriptions((feeds) => feeds.map((feed) => {
      if (feed.id !== id) return feed;
      const label = patch.label?.trim() || feed.label;
      const updated = { ...feed, url: patch.url?.trim() || feed.url, label };
      if (label !== feed.label) updated.autoLabel = false;
      return updated;
    }));
  }, []);

  return { feeds, addFeed, addStarterFeeds, removeFeed: removeFeedSubscription, toggleFeed, updateFeed, items, refreshing, refreshAll, lastRefreshedAt, errors };
}
