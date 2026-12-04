import { Globe } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useT } from "../lib/i18n";
import { SAMPLE_ARTICLE } from "../lib/sampleArticle";
import { ArticleReaderDialog } from "./ArticleReaderDialog";

export function SampleArticleReader({ onClose, onReadShared, children }: {
  onClose: () => void;
  onReadShared: () => void;
  children?: ComponentChildren;
}) {
  const t = useT();
  return (
    <ArticleReaderDialog
      article={SAMPLE_ARTICLE}
      focusClose
      onClose={onClose}
      footer={
        <footer class="ob-sample-footer">
          <button class="ob-btn ob-btn-accent" type="button" onClick={onReadShared}>
            <Globe size={16} />
            {t("onboarding.welcomeReadShared")}
          </button>
          {children}
        </footer>
      }
    />
  );
}
