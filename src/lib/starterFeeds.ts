export const STARTER_FEEDS = [
  { labels: { ja: "NHKニュース", en: "NHK News", zh: "NHK 新闻" }, url: "https://www.nhk.or.jp/rss/news/cat0.xml" },
  { labels: { ja: "BBCニュース", en: "BBC News", zh: "BBC 新闻" }, url: "https://feeds.bbci.co.uk/news/rss.xml" },
  { labels: { ja: "ガーディアン", en: "The Guardian", zh: "卫报" }, url: "https://www.theguardian.com/world/rss" },
];

export function isStarterFeed(url: string): boolean {
  return STARTER_FEEDS.some((feed) => feed.url === url);
}
