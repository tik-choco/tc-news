// Generic "nothing here yet" placeholder used across the feed/articles/shared
// views. Icon + title + optional description + optional action button, all
// centered in the available space. Purely presentational — callers decide
// when to render it (empty list, initial load, etc).
import type { ComponentChildren, ComponentType, JSX } from "preact";

export function EmptyState(props: {
  icon: ComponentType<{ size?: number | string }>;
  title: string;
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  description?: string;
  action?: ComponentChildren;
}): JSX.Element {
  const Icon = props.icon;
  const Heading = `h${props.level ?? 2}` as const;
  return (
    <div class="empty-state">
      <div class="empty-state-icon" aria-hidden="true">
        <Icon size={28} />
      </div>
      <Heading class="empty-state-title">{props.title}</Heading>
      {props.description ? <p class="empty-state-description">{props.description}</p> : null}
      {props.action ? <div class="empty-state-action">{props.action}</div> : null}
    </div>
  );
}
