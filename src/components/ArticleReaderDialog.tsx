import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { X } from "lucide-preact";
import { useT } from "../lib/i18n";
import type { NewsArticle } from "../types";
import { ArticleReader } from "./ArticleReader";
import "../styles/readerModal.css";

export function ArticleReaderDialog({
  article,
  children,
  footer,
  focusClose = false,
  onClose,
}: {
  article: NewsArticle;
  children?: ComponentChildren;
  footer?: ComponentChildren;
  focusClose?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (focusClose) closeButton.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close.current();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [focusClose]);

  return (
    <div class="reader-modal-overlay" onClick={onClose}>
      <div
        class="reader-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label={article.title || t("articles.untitledArticle")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          ref={closeButton}
          type="button"
          class="reader-modal-close"
          onClick={onClose}
          title={t("common.close")}
          aria-label={t("common.close")}
        >
          <X size={18} />
        </button>
        {children}
        <div class="reader-modal-body">
          <ArticleReader article={article} />
          {footer}
        </div>
      </div>
    </div>
  );
}
