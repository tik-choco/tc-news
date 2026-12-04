// "New since the last Home visit": shared by the inbox marker and the Home
// tab badge / page title count so both agree on what counts as new.
import type { FeedItem } from "../types";
import { groupNearDuplicateItems } from "./feedDedupe";

/** Whether `item` arrived after the last Home visit. */
export function isNewSinceLastVisit(item: FeedItem, lastVisitAt: number | null | undefined): boolean {
  if (lastVisitAt == null) return false;
  const arrivedAt = item.fetchedAt || item.publishedAt;
  return arrivedAt > lastVisitAt;
}

/** Number of stories (near-duplicates counted once, as in the inbox) that
 * arrived after the last Home visit. 0 before the first visit. */
export function countNewSinceLastVisit(items: FeedItem[], lastVisitAt: number | null | undefined): number {
  if (lastVisitAt == null) return 0;
  const groups = groupNearDuplicateItems([...items].sort((a, b) => b.publishedAt - a.publishedAt));
  return groups.filter((group) => isNewSinceLastVisit(group.item, lastVisitAt)).length;
}
