// ホームタブ下部の折りたたみ可能な「新着アイテム受信箱」。旧FeedViewが
// メインコンテンツとして表示していたRSS新着グリッド(カテゴリフィルタ込み)
// を、記事優先レイアウトへの移行に伴いここへ独立させた。開閉状態は
// localStorageに永続化し、次回訪問時も同じ表示状態を保つ。
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { memo } from "preact/compat";
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { CheckCircle2, ChevronDown, ChevronUp, Inbox, Rss } from "lucide-preact";
import type { FeedItem } from "../types";
import { useLinkPreview } from "../hooks/useLinkPreview";
import { mediaPreviewsEnabled } from "../lib/linkPreview";
import { formatRelativeTime } from "./ArticleCard";
import { EmptyState } from "./EmptyState";
import { ARTICLE_CATEGORIES, categoryLabelKey, coerceCategory, type ArticleCategory } from "../lib/categories";
import { useLocale, useT, type Locale } from "../lib/i18n";
import { groupNearDuplicateItems } from "../lib/feedDedupe";
import { isNewSinceLastVisit } from "../lib/newSinceLastVisit";
import { safeSetItem } from "../lib/safeStorage";
import type { InterestState } from "../lib/recommendationTypes";
import { feedCandidate } from "../lib/recommendationCandidates";
import { useRankedCandidates } from "../hooks/useRecommendations";
import { RecommendationItem } from "./RecommendationItem";
import "../styles/feedInbox.css";

const COLLAPSE_STORAGE_KEY = "tc-news:feed-inbox-collapsed";

// 長押し(モバイルの選択モード起動)の判定パラメータ。
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_PX = 10;

// 新着アイテムグリッドは最大MAX_FEED_ITEMS(feedStore.ts)件まで溜まりうる
// ため、一度に全件は描画しない。カードが記事グリッドより小ぶりなぶん初期
// 件数は多めにしつつ、スクロールで段階的に伸ばす(500件一括の
// 「すべて表示」だと逆にUXが悪い)。
const DEFAULT_VISIBLE_COUNT = 30;
const LOAD_MORE_STEP = 30;

function readCollapsedInitial(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  // safeSetItem is best-effort (private mode等でも開閉自体は動く) — 戻り値は無視。
  safeSetItem(COLLAPSE_STORAGE_KEY, collapsed ? "1" : "0");
}

/** 新着カード1件分。プレビュー取得はカード単位のフックが必要なため、
 * ここを独立コンポーネントに切り出している(元は items.map 内のインライン
 * JSXだった)。
 *
 * memo()でラップ: 新着グリッドは選択モードのトグルや無関係なホーム状態の
 * 変化でも親(FeedInbox)ごと再レンダリングされうるため、item/checked等が
 * 変わらないカードの再描画(プレビュー再取得やタイマー再生成)を防ぐ。
 * 呼び出し側(FeedInbox)はコールバックpropsをitem単位のインライン関数で
 * ラップせず、id/itemを引数に取る安定した関数をそのまま渡しているので、
 * デフォルトの浅い比較で十分効く。 */
const FeedItemCard = memo(function FeedItemCard(props: {
  item: FeedItem;
  duplicates?: FeedItem[];
  index: number;
  checked: boolean;
  selectionActive: boolean;
  onToggleSelect: (id: string) => void;
  onCheckboxInteract: (id: string, shiftKey: boolean) => void;
  /** 長押し(モバイル)で選択モードに入りつつ、このアイテムをトグルする。 */
  onLongPress: (id: string) => void;
  onOpen: (item: FeedItem) => void;
  locale: Locale;
  untitledLabel: string;
  selectAriaLabel: string;
}): JSX.Element {
  const {
    item,
    duplicates,
    index,
    checked,
    selectionActive,
    onToggleSelect,
    onCheckboxInteract,
    onLongPress,
    onOpen,
    locale,
    untitledLabel,
    selectAriaLabel,
  } = props;
  const t = useT();

  // RSSがすでに画像/動画を持っていればそれを使い、なければリンク先の
  // OGP相当プレビューを(設定が有効な間だけ)取りに行く。
  const wantPreview = mediaPreviewsEnabled() && !item.imageUrl && !item.videoUrl;
  const preview = useLinkPreview(wantPreview ? item.link : null);
  const imageUrl = mediaPreviewsEnabled() ? (item.imageUrl ?? preview?.imageUrl) : undefined;
  const videoUrl = mediaPreviewsEnabled() ? (item.videoUrl ?? preview?.videoUrl) : undefined;

  // Broken/hotlink-blocked images must not leave a broken-image icon behind.
  const [imgFailed, setImgFailed] = useState(false);
  const category = coerceCategory(item.category);

  // 長押し検出(モバイルの選択モード起動)用の内部状態。再レンダーを
  // 引き起こしたくないので全てrefで持つ。
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  function clearLongPressTimer() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function handleTouchStart(e: JSX.TargetedTouchEvent<HTMLDivElement>) {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      try {
        navigator.vibrate?.(15);
      } catch {
        // Vibration API未対応/権限拒否は無視して選択だけ続行。
      }
      suppressClickRef.current = true;
      onLongPress(item.id);
    }, LONG_PRESS_MS);
  }

  function handleTouchMove(e: JSX.TargetedTouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_PX) {
      clearLongPressTimer();
    }
  }

  function handleTouchEnd() {
    clearLongPressTimer();
  }

  function handleClick(e: JSX.TargetedMouseEvent<HTMLDivElement>) {
    // 長押しが発火した直後についてくるclickは無視(二重トグル防止)。
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (selectionActive) {
      // shift+クリックでチェックボックスと同じ範囲選択ロジックに乗せる。
      onCheckboxInteract(item.id, e.shiftKey);
    } else {
      onOpen(item);
    }
  }

  function handleKeyDown(e: JSX.TargetedKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (selectionActive) {
        onToggleSelect(item.id);
      } else {
        onOpen(item);
      }
    }
  }

  return (
    <div
      class={`feed-item-card${checked ? " feed-item-card--selected" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={selectionActive ? checked : undefined}
      style={{ "--card-index": index }}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {videoUrl ? (
        <video
          class="feed-item-media"
          src={videoUrl}
          controls
          preload="none"
          poster={imageUrl}
          playsInline
          onClick={(e) => e.stopPropagation()}
        />
      ) : imageUrl && !imgFailed ? (
        <img
          class="feed-item-media"
          src={imageUrl}
          alt=""
          loading="lazy"
          referrerpolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : null}
      <div class="feed-item-row">
        {selectionActive ? (
          <input
            type="checkbox"
            checked={checked}
            onChange={() => {
              // 実際の状態更新はonClick側(シフト範囲選択対応)で行うため、
              // 制御コンポーネント用の空ハンドラのみ用意しておく。
            }}
            onClick={(e) => {
              e.stopPropagation();
              // preventDefaultは呼ばない: ブラウザはclick配送の完了後に
              // キャンセル済みチェックボックスのDOM状態を巻き戻すが、Preactの
              // 再レンダー(マイクロタスク)はその巻き戻しより先に走るため、
              // 書き込んだchecked=trueが巻き戻しに潰されて「選択されたのに
              // チェックが出ない」状態になる。ネイティブのトグル結果と
              // ここでの状態更新は常に同じ値なので、素通しで整合する。
              onCheckboxInteract(item.id, e.shiftKey);
            }}
            aria-label={selectAriaLabel}
          />
        ) : null}
        <div class="feed-item-body">
          <span class="feed-item-title">{item.title || untitledLabel}</span>
          <div class="feed-item-meta">
            <span class="feed-item-source">{item.feedLabel}</span>
            <span class="feed-item-dot" aria-hidden="true">
              ・
            </span>
            <span class="feed-item-time">{formatRelativeTime(item.publishedAt, locale)}</span>
            {category ? <span class="category-chip">{t(categoryLabelKey(category))}</span> : null}
            {duplicates && duplicates.length > 0 ? (
              <span
                class="feed-item-dup"
                title={duplicates.map((d) => d.feedLabel).join(" / ")}
                aria-label={t("feed.inboxDupAria", { count: duplicates.length })}
              >
                +{duplicates.length}
              </span>
            ) : null}
          </div>
          {item.summary ? <p class="feed-item-summary">{item.summary}</p> : null}
        </div>
      </div>
    </div>
  );
});

export function FeedInbox(props: {
  items: FeedItem[];
  hasFeeds: boolean;
  lastVisitAt?: number | null;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  /** 複数idの選択状態を一括で設定(すべて選択/シフト範囲選択用)。 */
  onSelectMany: (ids: string[], selected: boolean) => void;
  onOpenItem: (item: FeedItem) => void;
  recommendationState?: InterestState;
  trackImpressions?: boolean;
  /** Opens feed management; offered when no feed is registered yet. */
  onManageFeeds?: () => void;
  noFeedsAction?: ComponentChildren;
  /** Refreshes every feed; offered when the user has read everything. */
  onRefresh?: () => void;
}): JSX.Element {
  const { items, selectedIds, onToggleSelect, onSelectMany, onOpenItem } = props;
  const t = useT();
  const { locale } = useLocale();
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedInitial);
  const [filter, setFilter] = useState<ArticleCategory | "new" | null>(null);
  // 明示的な選択モード。トグルボタン(または長押し)で入り、「完了」で
  // 抜ける。selectedIds.sizeが0になっても勝手には終了しない。
  const [selectionMode, setSelectionMode] = useState(false);

  // 新着グリッドの初期描画件数。最大MAX_FEED_ITEMS(500)件を一度に描画
  // しないためのキャップで、スクロールで段階的に伸びる。カテゴリ
  // フィルタ切り替えなど、表示対象の集合が丸ごと変わる操作では
  // resetVisibleCount()で初期値に戻す。
  const [visibleCount, setVisibleCount] = useState(DEFAULT_VISIBLE_COUNT);
  const resetVisibleCount = useCallback(() => setVisibleCount(DEFAULT_VISIBLE_COUNT), []);

  // シフトクリックによる範囲選択の起点。直近でチェックボックスを操作した
  // 代表アイテムのidを覚えておく(選択トグルの再レンダーは挟まない)。
  const selectionAnchorRef = useRef<string | null>(null);

  // ほぼ同一ニュース(複数ソースからの同一トピック)を1カードにまとめる。
  // itemsはnewest-first前提で、各クラスタの先頭が代表として表示される。
  const rawGroups = useMemo(() => groupNearDuplicateItems([...items].sort((a, b) => b.publishedAt - a.publishedAt)), [items]);
  const candidates = useMemo(() => rawGroups.map(({ item }) => feedCandidate(item)), [rawGroups]);
  const ranked = useRankedCandidates(candidates, props.recommendationState);
  const groupById = useMemo(() => new Map(rawGroups.map((group) => [group.item.id, group])), [rawGroups]);
  const groups = props.recommendationState ? ranked.map((r) => groupById.get(r.candidate.id)!) : rawGroups;
  const rankedById = new Map(ranked.map((r) => [r.candidate.id, r]));
  const impressionSession = useMemo(() => crypto.randomUUID(), [props.recommendationState]);

  // Categories actually present among the current group representatives,
  // in taxonomy order — the filter bar only ever offers chips a user could
  // actually use.
  const presentCategories = useMemo(() => {
    const seen = new Set<ArticleCategory>();
    for (const group of groups) {
      const cat = coerceCategory(group.item.category);
      if (cat) seen.add(cat);
    }
    return ARTICLE_CATEGORIES.filter((cat) => seen.has(cat));
  }, [groups]);

  const filteredGroups = filter && filter !== "new"
    ? groups.filter((group) => coerceCategory(group.item.category) === filter)
    : groups;
  const { visibleGroups, newCount } = useMemo(() => {
    const lastVisitAt = props.lastVisitAt;
    if (lastVisitAt == null) return { visibleGroups: filter === "new" ? [] : filteredGroups, newCount: 0 };

    const newGroups: typeof filteredGroups = [];
    const olderGroups: typeof filteredGroups = [];
    for (const group of filteredGroups) {
      (isNewSinceLastVisit(group.item, lastVisitAt) ? newGroups : olderGroups).push(group);
    }
    return { visibleGroups: filter === "new" ? newGroups : [...newGroups, ...olderGroups], newCount: newGroups.length };
  }, [filteredGroups, filter, props.lastVisitAt]);
  const visibleIds = useMemo(() => visibleGroups.map((group) => group.item.id), [visibleGroups]);

  // 実際にDOMへ描画するのは先頭visibleCount件のみ。「選択」「シフト範囲
  // 選択」「すべて選択」等の操作対象は引き続きvisibleGroups/visibleIds
  // (フィルタ後の全件)を使う — ユーザーが「すべて選択」した際に未描画分
  // が選ばれないと直感に反するため。
  const shownGroups = visibleGroups.slice(0, visibleCount);
  const dividerIndex = newCount >= shownGroups.length ? 0 : newCount;
  const remainingCount = visibleGroups.length - shownGroups.length;
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (collapsed || remainingCount <= 0 || !sentinel) return;

    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || !entries.some((entry) => entry.isIntersecting)) return;
      // One batch per observation; observe again after the new cards render.
      active = false;
      observer.disconnect();
      setVisibleCount((count) => count + LOAD_MORE_STEP);
    }, { rootMargin: "0px 0px 400px 0px" });
    observer.observe(sentinel);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [collapsed, filter, visibleCount, remainingCount]);

  // 選択UI(チェックボックス等)の表示条件: 選択モード中、またはモーダル
  // 側の「選択に追加」等で既に何か選ばれている場合。
  const selectionActive = selectionMode || selectedIds.size > 0;
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  function changeFilter(next: typeof filter) {
    setFilter(next);
    resetVisibleCount();
  }

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      writeCollapsed(next);
      return next;
    });
  }

  // チェックボックス操作の一本化: 通常クリックはトグル、shift+クリックは
  // 直前の操作対象(アンカー)から今回クリックした代表までの範囲を、
  // クリックした項目の「次の状態」で一括反映する。useCallbackでラップし、
  // FeedItemCard(memo化済み)へ安定した参照として渡す — 無関係な親の
  // 再レンダーでカードごと再生成されるインライン関数を避けるため。
  const handleCheckboxInteract = useCallback(
    (id: string, shiftKey: boolean) => {
      const anchor = selectionAnchorRef.current;
      if (shiftKey && anchor && anchor !== id) {
        const anchorIdx = visibleIds.indexOf(anchor);
        const targetIdx = visibleIds.indexOf(id);
        if (anchorIdx !== -1 && targetIdx !== -1) {
          const start = Math.min(anchorIdx, targetIdx);
          const end = Math.max(anchorIdx, targetIdx);
          const rangeIds = visibleIds.slice(start, end + 1);
          onSelectMany(rangeIds, !selectedIds.has(id));
          selectionAnchorRef.current = id;
          return;
        }
      }
      onToggleSelect(id);
      selectionAnchorRef.current = id;
    },
    [visibleIds, selectedIds, onSelectMany, onToggleSelect],
  );

  // 長押しで選択モードに入りつつ、そのアイテムをトグルする。同じ理由で
  // useCallback化(idを引数に取るので、FeedItemCard側のインラインラップが
  // 不要になる)。
  const handleLongPress = useCallback(
    (id: string) => {
      setSelectionMode(true);
      onToggleSelect(id);
    },
    [onToggleSelect],
  );

  function handleSelectAllToggle() {
    onSelectMany(visibleIds, !allVisibleSelected);
  }

  // 選択モードの終了(「完了」ボタン)。選択中のアイテムも合わせて解除する。
  function handleSelectionModeExit() {
    if (selectedIds.size > 0) {
      onSelectMany([...selectedIds], false);
    }
    setSelectionMode(false);
  }

  return (
    <section class="feed-inbox">
      <div class="feed-inbox-head">
        <h2 class="feed-inbox-heading">
          <Inbox size={16} /> {t("feed.inboxHeading")}
          {groups.length > 0 ? <span class="feed-inbox-count">{groups.length}</span> : null}
        </h2>
        <p class="feed-inbox-hint">{t("feed.inboxHint")}</p>
        {!collapsed && visibleGroups.length > 0 ? (
          <>
            {selectionActive ? (
              <button type="button" class="btn btn-ghost btn-small" onClick={handleSelectAllToggle}>
                {allVisibleSelected ? t("feed.inboxClearSelection") : t("feed.inboxSelectAll")}
              </button>
            ) : null}
            <button
              type="button"
              class="btn btn-ghost btn-small"
              onClick={() => (selectionMode ? handleSelectionModeExit() : setSelectionMode(true))}
            >
              {selectionMode ? t("feed.inboxSelectModeExit") : t("feed.inboxSelectMode")}
            </button>
          </>
        ) : null}
        <button
          type="button"
          class="icon-btn"
          onClick={toggleCollapsed}
          title={collapsed ? t("feed.inboxExpandAria") : t("feed.inboxCollapseAria")}
          aria-label={collapsed ? t("feed.inboxExpandAria") : t("feed.inboxCollapseAria")}
        >
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>

      {!collapsed && groups.length > 0 && (props.lastVisitAt != null || presentCategories.length > 0 || filter === "new") ? (
        <div class="feed-filter-bar">
          <button
            type="button"
            class={`feed-filter-chip${filter === null ? " feed-filter-chip--active" : ""}`}
            aria-pressed={filter === null}
            onClick={() => changeFilter(null)}
          >
            {t("common.categoryAll")}
          </button>
          {props.lastVisitAt != null || filter === "new" ? (
            <button
              type="button"
              class={`feed-filter-chip${filter === "new" ? " feed-filter-chip--active" : ""}`}
              aria-pressed={filter === "new"}
              onClick={() => changeFilter(filter === "new" ? null : "new")}
            >
              {t("feed.inboxNewOnly")}
            </button>
          ) : null}
          {presentCategories.map((cat) => (
            <button
              type="button"
              key={cat}
              class={`feed-filter-chip${filter === cat ? " feed-filter-chip--active" : ""}`}
              aria-pressed={filter === cat}
              onClick={() => changeFilter(cat)}
            >
              {t(categoryLabelKey(cat))}
            </button>
          ))}
        </div>
      ) : null}

      {collapsed ? null : groups.length === 0 ? (
        rawGroups.length > 0 ? (
          <EmptyState icon={Rss} title={t("feed.emptyTitle")} description={t("recommendation.empty")} />
        ) : !props.hasFeeds ? (
          <EmptyState
            icon={Rss}
            title={t("feed.inboxNoFeedsTitle")}
            description={t("feed.inboxNoFeedsDescription")}
            action={(props.onManageFeeds || props.noFeedsAction) ? (
              <div class="feed-starter-actions">
                {props.onManageFeeds ? (
                  <button type="button" class="btn btn-primary" onClick={props.onManageFeeds}>
                    {t("feed.inboxAddFirstFeed")}
                  </button>
                ) : null}
                {props.noFeedsAction}
              </div>
            ) : undefined}
          />
        ) : (
          <EmptyState
            icon={CheckCircle2}
            title={t("feed.inboxCaughtUpTitle")}
            description={t("feed.inboxCaughtUpDescription")}
            action={props.onRefresh ? (
              <button type="button" class="btn btn-ghost" onClick={props.onRefresh}>
                {t("feed.refreshNow")}
              </button>
            ) : undefined}
          />
        )
      ) : visibleGroups.length === 0 ? (
        // The chosen category can vanish after a refresh (its chip disappears
        // with it), so always offer a way back to the full list here.
        <EmptyState
          icon={Inbox}
          title={t("feed.inboxFilterEmptyTitle")}
          description={filter === "new" ? undefined : t("feed.inboxFilterEmptyDescription")}
          action={(
            <button
              type="button"
              class="btn btn-ghost"
              onClick={() => changeFilter(null)}
            >
              {t("feed.inboxClearFilter")}
            </button>
          )}
        />
      ) : (
        <div class="feed-inbox-body">
          <div class={`feed-items-grid${selectionActive ? " feed-items-grid--selecting" : ""}`}>
            {shownGroups.map((group, index) => {
              const card = <FeedItemCard
                key={group.item.id}
                item={group.item}
                duplicates={group.duplicates}
                index={index}
                checked={selectedIds.has(group.item.id)}
                selectionActive={selectionActive}
                onToggleSelect={onToggleSelect}
                onCheckboxInteract={handleCheckboxInteract}
                onLongPress={handleLongPress}
                onOpen={onOpenItem}
                locale={locale}
                untitledLabel={t("feed.untitledItem")}
                selectAriaLabel={t("feed.addToSelection")}
              />;
              const entry = props.recommendationState ? (
                <RecommendationItem key={group.item.id} entry={rankedById.get(group.item.id)!} position={index}
                  sessionId={impressionSession} enabled={props.recommendationState.enabled && props.trackImpressions !== false && !selectionActive}
                  personalized={props.recommendationState.enabled && props.recommendationState.mode === "recommended"}>
                  {card}
                </RecommendationItem>
              ) : card;
              return (
                <Fragment key={group.item.id}>
                  {filter !== "new" && newCount > 0 && index === dividerIndex ? (
                    <div class="feed-inbox-visit-divider">
                      {dividerIndex > 0 ? <span aria-hidden="true">↑ </span> : null}
                      {t("feed.inboxNewSinceVisit")}
                    </div>
                  ) : null}
                  {entry}
                </Fragment>
              );
            })}
          </div>
          {remainingCount > 0 ? (
            <div ref={loadMoreRef} class="feed-inbox-load-more" aria-hidden="true" />
          ) : null}
        </div>
      )}
    </section>
  );
}
