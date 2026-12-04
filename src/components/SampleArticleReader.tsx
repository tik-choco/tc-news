import { Globe } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useLocale, useT } from "../lib/i18n";
import { getSampleArticle } from "../lib/sampleArticle";
import { ArticleReaderDialog } from "./ArticleReaderDialog";

export function SampleArticleReader({ onClose, onReadShared, children }: {
  onClose: () => void;
  onReadShared: () => void;
  children?: ComponentChildren;
}) {
  const t = useT();
  const { locale } = useLocale();
  return (
    <ArticleReaderDialog
      article={getSampleArticle(locale)}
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
