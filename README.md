# TC News (tc-news)

**English** · [日本語](./README.ja.md) · [简体中文](./README.zh.md)

A news app that automatically collects RSS feeds, generates news articles with an LLM, and shares them with everyone over mistlib P2P rooms. Part of the tik-choco family (tc-chat / tc-note / tc-town, …).

## 30-second reading quick start

1. Open the [TC News demo](https://tik-choco.github.io/tc-news/).
2. On the welcome screen, select **Read a sample article (offline)**. The bundled sample opens without a connection, feeds, or article generation setup.

To read news shared by others, select **Read shared news (online)** instead. New shared stories need a network connection. Previously received stories saved on this device remain readable in Everyone while it reconnects. If the **Everyone** tab shows “Could not connect to shared news.”, select **Retry**, or select **Read a sample article** to open the bundled sample.

After onboarding, on an empty **Home**, select **Read a sample article** to reopen the bundled sample.

For current headlines with no setup, select **Add starter feeds** there. It adds DW News and NASA, which browsers can load directly. NHK News, BBC News, and The Guardian do not allow this, so Home links to their sites instead. To collect them in TC News, configure a CORS proxy in Settings (optional).

## Features

- **RSS collection** — Register RSS 2.0 / Atom feeds and collect them automatically on an interval. Feeds that block cross-origin requests are fetched through a configurable CORS proxy.
- **Personal recommendations** — The home RSS and global-news lists automatically learn from clicks and foreground reading on this device. Optional topic feedback is in each article's menu. In Settings → General → Recommendation settings, switch between For you and Latest, pause/reset learning, or restore hidden articles. Recommendation history stays local; this feature adds no external AI requests.
- **Automatic article generation** — Compose news articles (Markdown) from collected items with any OpenAI-compatible LLM, with streaming preview and an optional auto-generate mode.
- **P2P sharing** — Broadcast articles to a mistlib room with DID-signed wires. Everyone in the room receives them, with history replay for late joiners.
- **tc-chat integration** — Send generated articles to tc-chat through the same-origin shared bus (`note-article` topic).

## MCP connection

1. Open **Settings → General → MCP connection** and turn on **Enable MCP tools**. Publication is off by default.
2. Generate a pairing code in your MCP gateway, enter it in TC News, and select **Pair**. Approve TC News in the gateway if prompted. Keep TC News open while using the tools.
3. Use the `tc-news` tools to list feeds, search or filter articles by feed and unread status, open saved or cached article text and summaries, and get recommendations. Opening an article on Home marks it as read. Adding or removing a feed and changing an article's read status each require approval in TC News.

Turn off **Enable MCP tools** to pause publication and keep the pairing for later. Select **Unpair** to forget the gateway pairing.

To use articles in another app, approve both apps in the same MCP gateway and select an article in your MCP client. Pass only the fields needed for the intended use, such as the title, summary, source, and article link. For feed articles, use the subscription label as the source. Some saved articles have no link, so choose an operation that accepts an article without one.

## Development

```sh
cp .env.example .env   # optional: set MISTLIB_LOCAL for local engine development
npm install
npm run dev
```

The mistlib engine (`@tik-choco/mistlib`) and JS wrapper (`@tik-choco/mistlib-web`) come from npm. Normal development needs no Rust toolchain. Set `MISTLIB_LOCAL` as documented in `.env.example` to use a local engine build.

LLM providers are configured in the settings screen (base URL / API key / model). API keys are stored only in the browser's localStorage and never enter the repository.

In the tik-choco workspace, run `just dev tc-news` from the parent directory and open `http://localhost:8180/tc-news/`. RSS feeds, article full text, and link previews automatically use the workspace proxy's same-origin `/__cors/` relay after identifying it via `/__dev__/status`. This avoids browser CORS restrictions without relying on a public proxy during development. Standalone Vite and production builds fetch directly. No CORS proxy is set by default; if you enter one in Settings, it is used as a fallback and receives the feed and article URLs. Check that service's terms of use and make sure it is available and correctly configured. Reload the page after changing the development setup to clear cached fetch failures.

## Deployment

Pushing to `main` triggers GitHub Actions (`.github/workflows/deploy.yml`), which deploys to GitHub Pages with `VITE_BASE_PATH=/tc-news/`.

## Architecture

Preact + Vite + TypeScript with plain CSS, following the tik-choco family conventions. Articles are distributed over mistlib P2P rooms with DID-signed wires; same-browser hand-off to sibling apps uses the shared bus (BroadcastChannel).

Recommendations currently use text, tags, and categories with short/long-term interest decay, fresh-topic exploration, and source diversity. They rank already collected RSS and received global articles; they do not discover new sites. Reading waits, background tabs, and failed full-text loads do not count as full-article engagement. Recommendations update automatically after closing the reader or returning to Home; reading and multi-selection keep the list stable. Impression-only updates do not reorder cards. This is the first content-based implementation; semantic embeddings are a later stage.

The private recommendation store uses synchronous localStorage so pause settings are available before the asynchronous mist KV starts. It is bounded to 500 article records and 300 KB, and removes records older than 30 days when accessed. A separate small preference record preserves pause settings if saving the larger history fails. Reading tokens are invalidated by resets and external storage changes. Impressions are aggregated per article with session deduplication; a position-level analytics log is not collected.

Recommendation reasons are hidden during normal use. Enable Developer mode at the bottom of Settings to show them. This preference is specific to tc-news and does not switch dependencies. The settings footer also shows the runtime mistlib version, or `—` when unavailable. The shared diagnostic banner appears for development environments, local engines, or dirty builds, independently of Developer mode.
