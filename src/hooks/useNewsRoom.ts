// P2P sharing of NewsArticle records over a mistlib room. Simplified port of
// tc-chat's usePostStream + useHistorySync for a single "article" wire kind:
// article bodies are content-addressed via storage_add() and only the CID +
// metadata travel on the signed wire (see lib/newsWire.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import {
  getNode,
  subscribeEvent,
  isRawEvent,
  decodeRawPayload,
  storage_add,
  storage_get,
  DELIVERY_RELIABLE,
  EVENT_PEER_CONNECTED,
  EVENT_PEER_DISCONNECTED,
} from "../lib/mistClient";
import { ensureDidIdentity } from "../crypto/didIdentity";
import { localSenderId, resolveSender, signWire } from "../lib/wireSign";
import {
  appendFeedShareLog,
  appendProgramLog,
  appendProgramTranslationLog,
  appendReactionLog,
  appendViewLog,
  appendWireLog,
  isFeedShareWire,
  isProgramTranslationWire,
  isProgramWire,
  isReactionWire,
  isViewWire,
  loadFeedShareLog,
  loadProgramLog,
  loadProgramTranslationLog,
  loadReactionLog,
  loadSharedArticles,
  loadSharedPrograms,
  loadViewLog,
  loadWireLog,
  MAX_SHARED_ARTICLES,
  MAX_SHARED_PROGRAMS,
  newFeedShareWireId,
  newProgramTranslationWireId,
  newReactionWireId,
  newTranslationWireId,
  newViewWireId,
  sanitizeProgramTranslationContent,
  sanitizeSharedProgram,
  saveSharedArticles,
  saveSharedPrograms,
  type ArticleWire,
  type FeedShareWire,
  type HistoryRequestWire,
  type ProgramTranslationWire,
  type ProgramWire,
  type ReactionWire,
  type TranslationWire,
  type ViewWire,
} from "../lib/newsWire";
import { addReaction } from "../lib/reactionStore";
import { addView, hasViewed } from "../lib/viewStore";
import {
  getProgramTranslation,
  saveProgramTranslation,
  type ProgramTranslation,
} from "../lib/programTranslationStore";
import { getTranslation, saveTranslation, type ArticleTranslation } from "../lib/translationStore";
import { REACTION_KINDS, type NewsArticle, type RadioProgram, type ReactionKind } from "../types";

// Same-requester replay throttle: a peer that keeps re-broadcasting
// history-request (e.g. on repeated reconnects) only gets replayed to once
// per window, so a flaky link can't trigger a replay storm.
const HISTORY_ANSWER_THROTTLE_MS = 60_000;
// Per-peer throttle for the *re-request* sent on EVENT_PEER_CONNECTED (see
// below): distinct from HISTORY_ANSWER_THROTTLE_MS, which throttles us
// answering others' requests. This throttles us asking the same peer again.
const HISTORY_REREQUEST_THROTTLE_MS = 60_000;
// Ask once shortly after the room finishes joining, giving the article
// subscriber above time to mount so replayed wires aren't missed.
const HISTORY_REQUEST_DELAY_MS = 700;
// Stagger replayed wires so a large wire log doesn't burst all at once.
const REPLAY_STAGGER_MS = 40;

function isArticleWirePayload(value: unknown): value is ArticleWire {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === "tc-news:article" &&
    typeof v.id === "string" &&
    typeof v.fromId === "string" &&
    typeof v.fromName === "string" &&
    typeof v.timestamp === "number" &&
    typeof v.cid === "string" &&
    typeof v.signature === "string" &&
    // fromApp is optional (back-compat with pre-fromApp wires); if present it
    // must be a string. Not required — we don't gate receipt on it.
    (v.fromApp === undefined || typeof v.fromApp === "string")
  );
}

function isHistoryRequestPayload(value: unknown): value is HistoryRequestWire {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.type === "tc-news:history-request" && typeof v.fromId === "string" && typeof v.timestamp === "number";
}

function isTranslationWirePayload(value: unknown): value is TranslationWire {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === "tc-news:translation" &&
    typeof v.id === "string" &&
    typeof v.articleId === "string" &&
    typeof v.lang === "string" &&
    typeof v.fromId === "string" &&
    typeof v.fromName === "string" &&
    typeof v.timestamp === "number" &&
    typeof v.cid === "string" &&
    typeof v.signature === "string" &&
    (v.fromApp === undefined || typeof v.fromApp === "string")
  );
}

function sanitizeTranslationPayload(
  value: unknown,
): { articleId: string; lang: string; title: string; excerpt: string; body: string } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.articleId !== "string" || !v.articleId) return null;
  if (typeof v.lang !== "string" || !v.lang) return null;
  if (typeof v.title !== "string") return null;
  if (typeof v.body !== "string") return null;
  return {
    articleId: v.articleId,
    lang: v.lang,
    title: v.title,
    excerpt: typeof v.excerpt === "string" ? v.excerpt : "",
    body: v.body,
  };
}

function sanitizeSharedArticleCandidate(value: unknown): NewsArticle | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id) return null;
  if (typeof v.title !== "string") return null;
  if (typeof v.body !== "string") return null;
  if (typeof v.authorDid !== "string") return null;
  if (typeof v.createdAt !== "number") return null;
  return {
    id: v.id,
    title: v.title,
    excerpt: typeof v.excerpt === "string" ? v.excerpt : "",
    body: v.body,
    tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === "string") : [],
    sourceLinks: Array.isArray(v.sourceLinks)
      ? v.sourceLinks.filter(
          (s): s is { title: string; url: string } =>
            !!s && typeof s === "object" && typeof (s as Record<string, unknown>).title === "string" && typeof (s as Record<string, unknown>).url === "string",
        )
      : [],
    authorDid: v.authorDid,
    authorName: typeof v.authorName === "string" ? v.authorName : "",
    createdAt: v.createdAt,
    cid: typeof v.cid === "string" ? v.cid : undefined,
    shared: typeof v.shared === "boolean" ? v.shared : undefined,
    category: typeof v.category === "string" && v.category ? v.category : undefined,
    lang: typeof v.lang === "string" && v.lang ? v.lang : undefined,
    imageUrl: typeof v.imageUrl === "string" && v.imageUrl ? v.imageUrl : undefined,
  };
}

export function useNewsRoom(roomId: string, userName: string, enabled = true) {
  const [sharedArticles, setSharedArticles] = useState<NewsArticle[]>([]);
  const [sharedPrograms, setSharedPrograms] = useState<RadioProgram[]>([]);
  const [sharedFeeds, setSharedFeeds] = useState<FeedShareWire[]>([]);
  const [connected, setConnected] = useState(false);
  const [joinFailed, setJoinFailed] = useState(false);
  const [joinAttempt, setJoinAttempt] = useState(0);
  const [peers, setPeers] = useState(0);

  const sharedArticlesRef = useRef<NewsArticle[]>([]);
  const sharedProgramsRef = useRef<RadioProgram[]>([]);
  const sharedFeedsRef = useRef<FeedShareWire[]>([]);
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;

  useEffect(() => {
    setJoinFailed(false);
    if (!enabled) {
      // Caller (app.tsx) uses this to avoid double-joining the global room
      // when the private room *is* the global room. Do nothing: no
      // join/subscribe, and reset to the disconnected/empty shape.
      setSharedArticles([]);
      sharedArticlesRef.current = [];
      setSharedPrograms([]);
      sharedProgramsRef.current = [];
      setSharedFeeds([]);
      sharedFeedsRef.current = [];
      setConnected(false);
      setPeers(0);
      return;
    }
    setSharedArticles([]);
    sharedArticlesRef.current = [];
    setSharedPrograms([]);
    sharedProgramsRef.current = [];
    setConnected(false);
    setPeers(0);
    // Unlike sharedArticles/sharedPrograms (mist KV-backed, hydrated async
    // below), feed-share wires carry their full payload inline (see
    // newsWire.ts's FeedShareWire) — the replay log already *is* the full
    // record, so it can be read synchronously here instead of racing an async
    // load like the Promise.all below does for articles/programs.
    const initialFeeds = loadFeedShareLog(roomId);
    sharedFeedsRef.current = initialFeeds;
    setSharedFeeds(initialFeeds);
    const peerIds = new Set<string>();

    let cancelled = false;

    // loadSharedArticles/loadSharedPrograms now read through the mist KV
    // (lib/kvStore.ts's kvGetOrMigrate), so this initial load is async and
    // can in principle resolve after a wire has already hydrated something
    // into sharedArticlesRef/sharedProgramsRef below (a fast local KV read
    // racing a network wire is unlikely, but not impossible) — merge rather
    // than overwrite so a same-session hydrate never gets clobbered by the
    // slightly-stale load it raced.
    Promise.all([loadSharedArticles(roomId), loadSharedPrograms(roomId)]).then(([articles, programs]) => {
      if (cancelled) return;
      const mergedArticles = [
        ...sharedArticlesRef.current,
        ...articles.filter((a) => !sharedArticlesRef.current.some((x) => x.id === a.id)),
      ];
      sharedArticlesRef.current = mergedArticles;
      setSharedArticles(mergedArticles);
      const mergedPrograms = [
        ...sharedProgramsRef.current,
        ...programs.filter((p) => !sharedProgramsRef.current.some((x) => x.id === p.id)),
      ];
      sharedProgramsRef.current = mergedPrograms;
      setSharedPrograms(mergedPrograms);
    });
    // The swarm topic is the raw room id itself — no derived/obscured
    // channel id, so any peer joining the same room name lands in the same
    // swarm.
    const channelId = roomId;
    const answeredAt = new Map<string, number>();
    // Per-peer throttle for the targeted history re-request sent on
    // EVENT_PEER_CONNECTED (see below).
    const requestedAt = new Map<string, number>();

    // Mirrors saveSharedArticles's own sort/trim (see newsWire.ts) so the
    // in-memory ref/state driving rendering never grows past the same cap
    // applied to the persisted copy — otherwise a long-lived tab receiving a
    // steady stream of P2P articles would grow this array unboundedly even
    // though the persisted copy stays capped.
    function commitSharedArticles(next: NewsArticle[]) {
      const sorted = [...next].sort((a, b) => b.createdAt - a.createdAt);
      const trimmed = sorted.slice(0, MAX_SHARED_ARTICLES);
      sharedArticlesRef.current = trimmed;
      saveSharedArticles(roomId, trimmed);
      setSharedArticles(trimmed);
    }

    // Mirrors saveSharedPrograms's own sort/trim (see newsWire.ts) — same
    // rationale as commitSharedArticles above.
    function commitSharedPrograms(next: RadioProgram[]) {
      const sorted = [...next].sort((a, b) => b.createdAt - a.createdAt);
      const trimmed = sorted.slice(0, MAX_SHARED_PROGRAMS);
      sharedProgramsRef.current = trimmed;
      saveSharedPrograms(roomId, trimmed);
      setSharedPrograms(trimmed);
    }

    // No saveSharedFeeds counterpart: appendFeedShareLog (called by both
    // hydrateFeedShare and shareFeed below) is already the persistence layer
    // for feed-share wires — this just keeps in-memory state in sync with it.
    function commitSharedFeeds(next: FeedShareWire[]) {
      sharedFeedsRef.current = next;
      setSharedFeeds(next);
    }

    async function hydrateArticle(wire: ArticleWire) {
      try {
        if (sharedArticlesRef.current.some((a) => a.id === wire.id)) return; // duplicate, ignore
        // resolveSender still verifies wire.signature first (returns null on
        // failure, discarded below exactly like the old verifyWire check) —
        // its extra work (resolving a DID delegation to root) isn't needed
        // here since hydrateArticle has no same-person dedup, but every
        // hydrate* function goes through resolveSender uniformly per
        // did-delegation.md's "受信側" steps.
        if (!(await resolveSender(wire))) {
          console.warn("discarding article wire with invalid signature", wire.id);
          return;
        }
        appendWireLog(roomId, wire);
        const bytes = await storage_get(wire.cid);
        if (cancelled) return;
        const candidate = sanitizeSharedArticleCandidate(JSON.parse(new TextDecoder().decode(bytes)));
        if (!candidate) return;
        if (candidate.authorDid !== wire.fromId) {
          console.warn("discarding article wire: authorDid does not match wire fromId", wire.id);
          return;
        }
        if (sharedArticlesRef.current.some((a) => a.id === candidate.id)) return; // duplicate, ignore
        commitSharedArticles([{ ...candidate, shared: true }, ...sharedArticlesRef.current]);
      } catch (err) {
        console.error("failed to hydrate shared article", err);
      }
    }

    async function hydrateTranslation(wire: TranslationWire) {
      try {
        if (getTranslation(wire.articleId, wire.lang)) return; // already have one, skip the fetch entirely
        // See hydrateArticle's comment: resolveSender subsumes verifyWire
        // (still discards on a bad signature); no same-person dedup here.
        if (!(await resolveSender(wire))) {
          console.warn("discarding translation wire with invalid signature", wire.id);
          return;
        }
        appendWireLog(roomId, wire);
        const bytes = await storage_get(wire.cid);
        if (cancelled) return;
        const candidate = sanitizeTranslationPayload(JSON.parse(new TextDecoder().decode(bytes)));
        if (!candidate) return;
        if (candidate.articleId !== wire.articleId || candidate.lang !== wire.lang) return;
        if (getTranslation(wire.articleId, wire.lang)) return; // race: another wire's content landed first
        saveTranslation({
          id: wire.id,
          articleId: wire.articleId,
          lang: wire.lang,
          title: candidate.title,
          excerpt: candidate.excerpt,
          body: candidate.body,
          translatorDid: wire.fromId,
          translatorName: wire.fromName,
          translatedAt: wire.timestamp,
          cid: wire.cid,
        });
      } catch (err) {
        console.error("failed to hydrate translation", err);
      }
    }

    // Program wires mirror hydrateArticle's CID fetch + authorDid==fromId
    // check. They're excluded from newsWire.ts's NewsWire union (and thus
    // appendWireLog/loadWireLog — see that file's header comment), but they
    // do get their own dedicated replay log (loadProgramLog/appendProgramLog)
    // so late joiners still receive them via replayHistoryTo below.
    async function hydrateProgram(wire: ProgramWire) {
      try {
        if (sharedProgramsRef.current.some((p) => p.id === wire.id)) return; // duplicate, ignore
        // See hydrateArticle's comment: resolveSender subsumes verifyWire
        // (still discards on a bad signature); no same-person dedup here.
        if (!(await resolveSender(wire))) {
          console.warn("discarding program wire with invalid signature", wire.id);
          return;
        }
        appendProgramLog(roomId, wire);
        const bytes = await storage_get(wire.cid);
        if (cancelled) return;
        const candidate = sanitizeSharedProgram(JSON.parse(new TextDecoder().decode(bytes)));
        if (!candidate) return;
        if (candidate.authorDid !== wire.fromId) {
          console.warn("discarding program wire: authorDid does not match wire fromId", wire.id);
          return;
        }
        if (sharedProgramsRef.current.some((p) => p.id === candidate.id)) return; // duplicate, ignore
        commitSharedPrograms([{ ...candidate }, ...sharedProgramsRef.current]);
      } catch (err) {
        console.error("failed to hydrate shared program", err);
      }
    }

    // Program-translation wires mirror hydrateTranslation's CID fetch +
    // programId/lang cross-check, but the accept policy differs slightly:
    // unlike article translations (one-shot text), a program translation can
    // legitimately arrive twice — once text-only, once with audio added as a
    // later upgrade (ProgramView renders translated audio lazily, after the
    // text translation already exists and may already have been shared). So
    // this accepts either (a) we don't have a local record yet, or (b) our
    // local record has no audio yet and the incoming content does — an audio
    // upgrade of what we already have. Any other case (we already have text
    // and/or audio) is a no-op, keeping the dedup local-first like the other
    // hydrators. The store itself is NOT room-scoped (programTranslationStore
    // is a global local cache keyed programId×lang, same value regardless of
    // which room it arrived from), but the replay log is room-scoped just
    // like the program log (appendProgramTranslationLog/
    // loadProgramTranslationLog below).
    async function hydrateProgramTranslation(wire: ProgramTranslationWire) {
      try {
        // See hydrateArticle's comment: resolveSender subsumes verifyWire
        // (still discards on a bad signature); no same-person dedup here.
        if (!(await resolveSender(wire))) {
          console.warn("discarding program-translation wire with invalid signature", wire.id);
          return;
        }
        appendProgramTranslationLog(roomId, wire);
        const bytes = await storage_get(wire.cid);
        if (cancelled) return;
        const candidate = sanitizeProgramTranslationContent(JSON.parse(new TextDecoder().decode(bytes)));
        if (!candidate) return;
        if (candidate.programId !== wire.programId || candidate.lang !== wire.lang) return;
        const existing = getProgramTranslation(wire.programId, wire.lang);
        const isAudioUpgrade = !!existing && !existing.audioCids && !!candidate.audioCids;
        if (existing && !isAudioUpgrade) return; // already have an equal-or-better local record
        saveProgramTranslation({
          programId: wire.programId,
          lang: wire.lang,
          title: candidate.title,
          segmentTexts: candidate.segmentTexts,
          audioCids: candidate.audioCids,
          audioMime: candidate.audioMime,
          audioVoice: candidate.audioVoice,
          translatedAt: wire.timestamp,
          translatorDid: wire.fromId,
          translatorName: wire.fromName,
        });
      } catch (err) {
        console.error("failed to hydrate program translation", err);
      }
    }

    // Like reactions, feed-share wires carry no CID — the wire *is* the
    // payload, so there's no storage_get hop and no authorDid cross-check
    // (there's nothing to cross-check against; url/label just travel signed).
    // Dedup is by wire id (not url): the same feed can legitimately be
    // reshared by different peers, or re-shared later with an updated label,
    // and each such wire is its own entry in the list — it's importSharedFeed
    // (lib/feedShare.ts) that de-dupes by URL when a user actually imports
    // one into their own feed list.
    async function hydrateFeedShare(wire: FeedShareWire) {
      try {
        if (sharedFeedsRef.current.some((w) => w.id === wire.id)) return; // duplicate wire, ignore
        // See hydrateArticle's comment: resolveSender subsumes verifyWire
        // (still discards on a bad signature); no same-person dedup here.
        if (!(await resolveSender(wire))) {
          console.warn("discarding feed-share wire with invalid signature", wire.id);
          return;
        }
        appendFeedShareLog(roomId, wire);
        if (cancelled) return;
        commitSharedFeeds([wire, ...sharedFeedsRef.current]);
      } catch (err) {
        console.error("failed to hydrate shared feed", err);
      }
    }

    // Reactions carry no CID — the wire *is* the payload. The wire guard only
    // checks kind is a string (so unknown future kinds don't break wire
    // validation); membership in REACTION_KINDS is the semantic check here.
    // reactionStore.addReaction dedups by (targetId, kind, fromId), and only
    // a genuinely-new reaction is appended to the (separate) reaction log for
    // replay to newcomers.
    async function hydrateReaction(wire: ReactionWire) {
      try {
        const resolved = await resolveSender(wire);
        if (!resolved) {
          console.warn("discarding reaction wire with invalid signature", wire.id);
          return;
        }
        if (cancelled) return;
        if (!(REACTION_KINDS as readonly string[]).includes(wire.kind)) return; // unknown kind, ignore
        if (wire.targetType !== "article" && wire.targetType !== "program") return;
        // 同一人物判定はroot基準(resolved.id): DID委譲(did-delegation.md)が
        // 有効なfromId(leaf)はresolved.idでrootに解決されるため、同じ人が
        // 別オリジン/デバイス(=別leaf)から反応しても1回にデデュープできる。
        // 委譲が無い/無効なときはresolved.id === wire.fromIdなので従来と
        // 同じ挙動(reactionStore.addReactionは(targetId, kind, fromId)で
        // デデュープする)。fromNameは署名した鍵の表示名なのでwire.fromNameの
        // ままでよい(root/leafどちらで集計するかとは無関係)。
        //
        // 注意: 既存ユーザーのlocalStorage上のリアクション記録はleaf DIDで
        // キーされている。委譲を受けた直後の1回だけ、同じ対象への既存の反応が
        // (leafキーの古い記録とrootキーの新しい記録が別エントリになるため)
        // 再カウントされ得る。委譲は失効リストを持たない設計(短命TTLで回す)
        // なので過去分をrootへ書き換える移行処理は行わず、この1回限りのズレは
        // 許容する。
        const isNew = addReaction({
          targetId: wire.targetId,
          targetType: wire.targetType,
          kind: wire.kind as ReactionKind,
          fromId: resolved.id,
          fromName: wire.fromName,
          timestamp: wire.timestamp,
        });
        if (isNew) appendReactionLog(roomId, wire);
      } catch (err) {
        console.error("failed to apply reaction wire", err);
      }
    }

    // Views carry no CID either — same self-contained shape as reactions,
    // minus `kind`. viewStore.addView dedups by (targetId, fromId), and only
    // a genuinely-new view is appended to its own replay log.
    async function hydrateView(wire: ViewWire) {
      try {
        const resolved = await resolveSender(wire);
        if (!resolved) {
          console.warn("discarding view wire with invalid signature", wire.id);
          return;
        }
        if (cancelled) return;
        if (wire.targetType !== "article" && wire.targetType !== "program") return;
        // 同一人物判定はroot基準(resolved.id)。理由・移行期の再カウントに
        // ついての注意点はhydrateReactionの同じコメントを参照(viewStoreは
        // reactionStoreと対称の(targetId, fromId)デデュープ方針)。
        const isNew = addView({
          targetId: wire.targetId,
          targetType: wire.targetType,
          fromId: resolved.id,
          timestamp: wire.timestamp,
        });
        if (isNew) appendViewLog(roomId, wire);
      } catch (err) {
        console.error("failed to apply view wire", err);
      }
    }

    function replayHistoryTo(requesterId: string) {
      const now = Date.now();
      if (now - (answeredAt.get(requesterId) ?? 0) < HISTORY_ANSWER_THROTTLE_MS) return;
      answeredAt.set(requesterId, now);
      const log = loadWireLog(roomId);
      // Reaction wires live in their own log (see newsWire.ts) but ride the
      // same staggered replay: the reaction indices continue after the wire
      // log's so the two logs don't burst onto the link at the same time.
      const reactionLog = loadReactionLog(roomId);
      // View wires also live in their own log (see hydrateView above) and
      // ride the same staggered replay, continuing after the wire/reaction
      // logs so none of the three bursts onto the link at once.
      const viewLog = loadViewLog(roomId);
      // Program wires also live in their own log (see hydrateProgram above)
      // and ride the same staggered replay, continuing after the wire/
      // reaction/view logs so none of the four bursts onto the link at once.
      const programLog = loadProgramLog(roomId);
      // Program-translation wires also live in their own log (see
      // hydrateProgramTranslation above) and ride the same staggered replay,
      // continuing after the wire/reaction/view/program logs so none of the
      // six bursts onto the link at once.
      const programTranslationLog = loadProgramTranslationLog(roomId);
      // Feed-share wires also live in their own log (see hydrateFeedShare
      // above) and ride the same staggered replay, continuing after the
      // wire/reaction/view/program/program-translation logs so none of the
      // six bursts onto the link at once.
      const feedShareLog = loadFeedShareLog(roomId);
      if (
        log.length === 0 &&
        reactionLog.length === 0 &&
        viewLog.length === 0 &&
        programLog.length === 0 &&
        programTranslationLog.length === 0 &&
        feedShareLog.length === 0
      )
        return;
      getNode().then((node) => {
        log.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, index * REPLAY_STAGGER_MS);
        });
        reactionLog.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, (log.length + index) * REPLAY_STAGGER_MS);
        });
        viewLog.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, (log.length + reactionLog.length + index) * REPLAY_STAGGER_MS);
        });
        programLog.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, (log.length + reactionLog.length + viewLog.length + index) * REPLAY_STAGGER_MS);
        });
        programTranslationLog.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, (log.length + reactionLog.length + viewLog.length + programLog.length + index) * REPLAY_STAGGER_MS);
        });
        feedShareLog.forEach((wire, index) => {
          setTimeout(() => {
            if (cancelled) return;
            node.sendMessage(requesterId, wire, DELIVERY_RELIABLE, channelId);
          }, (log.length + reactionLog.length + viewLog.length + programLog.length + programTranslationLog.length + index) * REPLAY_STAGGER_MS);
        });
      });
    }

    const unsubscribe = subscribeEvent((eventType, fromId, payload, evtRoomId) => {
      if (cancelled) return;
      if (isRawEvent(eventType)) {
        if (evtRoomId && evtRoomId !== channelId) return; // not this room's traffic
        const decoded = decodeRawPayload(payload);
        if (isArticleWirePayload(decoded)) {
          hydrateArticle(decoded);
        } else if (isTranslationWirePayload(decoded)) {
          hydrateTranslation(decoded);
        } else if (isProgramWire(decoded)) {
          hydrateProgram(decoded);
        } else if (isProgramTranslationWire(decoded)) {
          hydrateProgramTranslation(decoded);
        } else if (isReactionWire(decoded)) {
          hydrateReaction(decoded);
        } else if (isViewWire(decoded)) {
          hydrateView(decoded);
        } else if (isFeedShareWire(decoded)) {
          hydrateFeedShare(decoded);
        } else if (isHistoryRequestPayload(decoded)) {
          replayHistoryTo(fromId);
        }
        return;
      }
      if (eventType === EVENT_PEER_CONNECTED) {
        // mistlib does not scope EVENT_PEER_CONNECTED/DISCONNECTED to a room
        // — peer ids are node-wide, not per-room (unlike EVENT_RAW, whose
        // evtRoomId we do filter on above). Confirmed by cross-checking the
        // sibling tc-chat app's usePresence.ts, which tracks peers the same
        // way and does not filter these two event types by evtRoomId either.
        // So this stays a global peer count, matching prior behavior
        // (conservative: not narrowing scope without a confirmed room field).
        peerIds.add(fromId);
        setPeers(peerIds.size);
        // Also re-send a *targeted* history-request to this newly-connected
        // peer: the original broadcast (700ms after join, below) can fire
        // before any peer connection exists, in which case it reaches no
        // one and is never retried. Since EVENT_PEER_CONNECTED is node-wide
        // rather than room-scoped (see comment above), this may fire for
        // peers outside this room too — harmless, since the receiver's
        // evtRoomId filter above discards traffic for other rooms.
        {
          const now = Date.now();
          if (now - (requestedAt.get(fromId) ?? 0) >= HISTORY_REREQUEST_THROTTLE_MS) {
            requestedAt.set(fromId, now);
            ensureDidIdentity()
              .then((id) => {
                if (cancelled) return;
                const request: HistoryRequestWire = {
                  type: "tc-news:history-request",
                  fromId: id.did,
                  timestamp: Date.now(),
                };
                getNode()
                  .then((node) => {
                    if (cancelled) return;
                    node.sendMessage(fromId, request, DELIVERY_RELIABLE, channelId);
                  })
                  .catch((err) => console.error("failed to send targeted history request", err));
              })
              .catch((err) => console.error("failed to send targeted history request", err));
          }
        }
      } else if (eventType === EVENT_PEER_DISCONNECTED) {
        peerIds.delete(fromId);
        setPeers(peerIds.size);
      }
    });

    let historyRequestTimer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      try {
        const node = await getNode();
        if (cancelled) return;
        await node.joinRoomAsync(roomId);
        if (cancelled) return;
        setConnected(true);
        historyRequestTimer = setTimeout(() => {
          if (cancelled) return;
          const identity = ensureDidIdentity();
          identity
            .then((id) => {
              if (cancelled) return;
              const request: HistoryRequestWire = {
                type: "tc-news:history-request",
                fromId: id.did,
                timestamp: Date.now(),
              };
              node.sendMessage(null, request, DELIVERY_RELIABLE, channelId);
            })
            .catch((err) => console.error("failed to broadcast history request", err));
        }, HISTORY_REQUEST_DELAY_MS);
      } catch (err) {
        console.error("failed to join news room", err);
        if (!cancelled) setJoinFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      if (historyRequestTimer) clearTimeout(historyRequestTimer);
      unsubscribe();
      setConnected(false);
      getNode()
        .then((node) => node.leaveRoom(roomId))
        .catch(() => {});
    };
  }, [roomId, enabled, joinAttempt]);

  async function share(article: NewsArticle): Promise<void> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const cid = await storage_add(`${article.id}.json`, new TextEncoder().encode(JSON.stringify(article)));
    const unsigned = {
      type: "tc-news:article" as const,
      id: article.id,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      cid,
      // Publishing app, for cross-app-family provenance. wireSign signs
      // every field except `signature` symmetrically (stableStringify, not a
      // fixed enum), so adding this field here doesn't desync signing from
      // verification.
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as ArticleWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendWireLog(roomIdRef.current, wire);
    const shared: NewsArticle = { ...article, cid, shared: true };
    const next = [shared, ...sharedArticlesRef.current.filter((a) => a.id !== article.id)];
    // Same cap as commitSharedArticles (see the P2P-hydrate effect above) —
    // sharing keeps this array capped at MAX_SHARED_ARTICLES too, not just
    // received articles.
    const trimmed = [...next].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SHARED_ARTICLES);
    sharedArticlesRef.current = trimmed;
    saveSharedArticles(roomIdRef.current, trimmed);
    setSharedArticles(trimmed);
  }

  async function shareTranslation(
    articleId: string,
    lang: string,
    content: { title: string; excerpt: string; body: string },
  ): Promise<ArticleTranslation> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const cid = await storage_add(
      `${articleId}.${lang}.json`,
      new TextEncoder().encode(JSON.stringify({ articleId, lang, ...content })),
    );
    const unsigned = {
      type: "tc-news:translation" as const,
      id: newTranslationWireId(),
      articleId,
      lang,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      cid,
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as TranslationWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendWireLog(roomIdRef.current, wire);
    return saveTranslation({
      id: wire.id,
      articleId,
      lang,
      title: content.title,
      excerpt: content.excerpt,
      body: content.body,
      translatorDid: identity.did,
      translatorName: userNameRef.current,
      translatedAt: wire.timestamp,
      cid,
    });
  }

  // Mirrors share(): the full RadioProgram JSON is content-addressed via
  // storage_add and only CID + metadata travel on the signed wire. The
  // stamped copy (authorDid/authorName/shared) is what gets CID'd, so the
  // receiver's authorDid===fromId check can pass. Program wires are excluded
  // from the article wireLog by design (see hydrateProgram above), but are
  // appended to the dedicated programLog (appendProgramLog, symmetric with
  // share()'s appendWireLog) so they're replayed to late joiners too.
  async function shareProgram(program: RadioProgram): Promise<RadioProgram> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const stamped: RadioProgram = {
      ...program,
      authorDid: identity.did,
      authorName: userNameRef.current,
      shared: true,
    };
    const cid = await storage_add(`${program.id}.program.json`, new TextEncoder().encode(JSON.stringify(stamped)));
    const unsigned = {
      type: "tc-news:program" as const,
      id: program.id,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      cid,
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as ProgramWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendProgramLog(roomIdRef.current, wire);
    const next = [stamped, ...sharedProgramsRef.current.filter((p) => p.id !== program.id)];
    // Same cap as commitSharedPrograms (see the P2P-hydrate effect above).
    const trimmed = [...next].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SHARED_PROGRAMS);
    sharedProgramsRef.current = trimmed;
    saveSharedPrograms(roomIdRef.current, trimmed);
    setSharedPrograms(trimmed);
    return stamped;
  }

  // Mirrors shareTranslation(): the translation content (text + already
  // content-addressed translated-audio CIDs, see ProgramTranslationContent)
  // is stored via storage_add and only the CID + metadata travel on the
  // signed wire. Appended to the dedicated programTranslationLog (symmetric
  // with shareProgram's appendProgramLog) so late joiners receive it too, and
  // saved to the local (non-room-scoped) programTranslationStore so the
  // sender's own UI reflects it without waiting for an echo.
  async function shareProgramTranslation(
    programId: string,
    lang: string,
    content: { title: string; segmentTexts: string[]; audioCids?: string[]; audioMime?: string; audioVoice?: string },
  ): Promise<ProgramTranslation> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const cid = await storage_add(
      `${programId}.${lang}.program-translation.json`,
      new TextEncoder().encode(JSON.stringify({ programId, lang, ...content })),
    );
    const unsigned = {
      type: "tc-news:program-translation" as const,
      id: newProgramTranslationWireId(),
      programId,
      lang,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      cid,
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as ProgramTranslationWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendProgramTranslationLog(roomIdRef.current, wire);
    // Unlike saveTranslation (translationStore.ts), saveProgramTranslation
    // returns void — build the record here, save it, and return it ourselves.
    const record: ProgramTranslation = {
      programId,
      lang,
      title: content.title,
      segmentTexts: content.segmentTexts,
      audioCids: content.audioCids,
      audioMime: content.audioMime,
      audioVoice: content.audioVoice,
      translatedAt: wire.timestamp,
      translatorDid: identity.did,
      translatorName: userNameRef.current,
    };
    saveProgramTranslation(record);
    return record;
  }

  // A reaction wire is self-contained (no CID hop). It goes on the wire, into
  // the room's reaction replay log, and straight into the local reactionStore
  // so the sender's own UI tally updates without waiting for an echo.
  async function sendReaction(
    targetId: string,
    targetType: "article" | "program",
    kind: ReactionKind,
  ): Promise<void> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const unsigned = {
      type: "tc-news:reaction" as const,
      id: newReactionWireId(),
      targetId,
      targetType,
      kind,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as ReactionWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendReactionLog(roomIdRef.current, wire);
    addReaction({
      targetId,
      targetType,
      kind,
      // 人単位のキーなので leaf ではなく localSenderId()(委譲があれば root)。
      // hydrateReaction 側が resolved.id で記録するので、ここを identity.did に
      // すると他ピア経由で戻ってきた自分のワイヤが別人扱いになり二重計上される。
      fromId: await localSenderId(),
      fromName: userNameRef.current,
      timestamp: unsigned.timestamp,
    });
  }

  // A view wire is self-contained (no CID hop), mirroring sendReaction, with
  // one difference: since a view is recorded automatically whenever a reader
  // opens an article/program (not a deliberate button press), an early
  // hasViewed() check skips signing/broadcasting a fresh wire for a target
  // this DID has already viewed — re-opening the same article repeatedly
  // must not spam the room with redundant wires. viewStore.addView's own
  // dedup (targetId, fromId) is the real backstop; this is just a network-
  // traffic optimization on top of it.
  async function sendView(targetId: string, targetType: "article" | "program"): Promise<void> {
    const identity = await ensureDidIdentity();
    // hasViewed / addView は人単位のキーなので localSenderId()(委譲があれば
    // root)で引く。ワイヤの fromId は署名鍵 = leaf のままである点に注意。
    const senderId = await localSenderId();
    if (hasViewed(targetId, senderId)) return;
    const node = await getNode();
    const unsigned = {
      type: "tc-news:view" as const,
      id: newViewWireId(),
      targetId,
      targetType,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as ViewWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendViewLog(roomIdRef.current, wire);
    addView({
      targetId,
      targetType,
      fromId: senderId,
      timestamp: unsigned.timestamp,
    });
  }

  // A feed-share wire is self-contained (no CID hop), mirroring sendReaction:
  // it goes on the wire, into the room's feed-share replay log, and straight
  // into local state so the sender's own UI shows it without waiting for an
  // echo.
  async function shareFeed(url: string, label: string): Promise<void> {
    const node = await getNode();
    const identity = await ensureDidIdentity();
    const unsigned = {
      type: "tc-news:feed-share" as const,
      id: newFeedShareWireId(),
      url,
      label,
      fromId: identity.did,
      fromName: userNameRef.current,
      timestamp: Date.now(),
      fromApp: "tc-news",
    };
    const wire = (await signWire(unsigned)) as FeedShareWire;
    node.sendMessage(null, wire, DELIVERY_RELIABLE, roomIdRef.current);
    appendFeedShareLog(roomIdRef.current, wire);
    const next = [wire, ...sharedFeedsRef.current.filter((w) => w.id !== wire.id)];
    sharedFeedsRef.current = next;
    setSharedFeeds(next);
  }

  return {
    sharedArticles,
    sharedPrograms,
    sharedFeeds,
    share,
    shareTranslation,
    shareProgram,
    shareProgramTranslation,
    sendReaction,
    sendView,
    shareFeed,
    connected,
    joinFailed,
    retryJoin: () => {
      if (enabled && joinFailed) {
        setJoinFailed(false);
        setJoinAttempt(joinAttempt + 1);
      }
    },
    peers,
  };
}
