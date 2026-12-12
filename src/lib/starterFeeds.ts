/**
 * Recommended sources. `direct` marks feeds that allow cross-origin reads, so
 * they load in the browser with no setup (checked 2026-12-12). The others
 * need a reader-configured CORS proxy; without one, Home links to `site`.
 */
export const STARTER_FEEDS = [
  {
    labels: { ja: "DWニュース（英語）", en: "DW News", zh: "德国之声（英语）" },
    url: "https://rss.dw.com/rdf/rss-en-all", site: "https://www.dw.com/en/", direct: true,
  },
  {
    labels: { ja: "NASA（英語）", en: "NASA", zh: "NASA（英语）" },
    url: "https://www.nasa.gov/feed/", site: "https://www.nasa.gov/news/", direct: true,
  },
  {
    labels: { ja: "NHKニュース", en: "NHK News", zh: "NHK 新闻" },
    url: "https://www.nhk.or.jp/rss/news/cat0.xml", site: "https://news.web.nhk/newsweb", direct: false,
  },
  {
    labels: { ja: "BBCニュース", en: "BBC News", zh: "BBC 新闻" },
    url: "https://feeds.bbci.co.uk/news/rss.xml", site: "https://www.bbc.com/news", direct: false,
  },
  {
    labels: { ja: "ガーディアン", en: "The Guardian", zh: "卫报" },
    url: "https://www.theguardian.com/world/rss", site: "https://www.theguardian.com/world", direct: false,
  },
];

export function isStarterFeed(url: string): boolean {
  return STARTER_FEEDS.some((feed) => feed.url === url);
}
