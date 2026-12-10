/*
 * A reply that finishes while the tab is in the background marks the tab's title,
 * so it can be spotted from another tab. The mark goes away when the tab is looked at again.
 */

let plainTitle: string | null = null;

function clear(): void {
  if (plainTitle === null) return;
  document.title = plainTitle;
  plainTitle = null;
  document.removeEventListener("visibilitychange", onVisible);
}

function onVisible(): void {
  if (document.visibilityState === "visible") clear();
}

export function noticeReplyArrived(senderName: string): void {
  if (document.visibilityState === "visible") return;
  if (plainTitle === null) {
    plainTitle = document.title;
    document.addEventListener("visibilitychange", onVisible);
  }
  document.title = `● ${senderName}의 답장 도착 · ${plainTitle}`;
}
