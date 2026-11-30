/**
 * Same-document traversal has already changed the URL by the time popstate
 * fires. Restore the original entry before Next can unmount the dirty editor,
 * then replay the traversal only after the user saves or discards.
 * Cross-document exits remain covered by beforeunload.
 */
export function guardHistoryDraft(confirm: (proceed: () => void) => void): () => void {
  const navigation = window.navigation
  const origin = navigation?.currentEntry
  if (!origin) return () => undefined

  let restore: { delta: number } | null = null
  let allowed: string | null = null
  // Chromium's React traversal can commit before popstate, so cancel there.
  // WebKit needs entry restoration: rapid repeated native cancellations can
  // advance its history index even while the original URL remains visible.
  const cancelNativeTraversal = /(?:Chrome|Chromium)\//.test(navigator.userAgent)
  const replay = (key: string, delta: number) => {
    allowed = key
    window.history.go(delta)
  }
  const traverse = (event: NavigateEvent) => {
    if (event.navigationType !== 'traverse' || !event.destination.sameDocument) return
    if (event.destination.key === allowed) return
    // React observes navigate before popstate in Chromium. Stop it before it
    // can hide the editor and clean up its effects.
    event.stopImmediatePropagation()
    if (cancelNativeTraversal && event.cancelable) {
      event.preventDefault()
      const { key, index } = event.destination
      confirm(() => replay(key, index - origin.index))
    }
  }
  const pop = (event: PopStateEvent) => {
    if (navigation.currentEntry?.key === allowed) {
      allowed = null
      return
    }
    const destination = navigation.currentEntry
    if (!destination) return
    if (destination.key === origin.key) {
      if (!restore) return
      event.stopImmediatePropagation()
      const { delta } = restore
      restore = null
      confirm(() => {
        const entry = navigation.entries().find((entry) => entry.index === origin.index + delta)
        if (entry) replay(entry.key, delta)
      })
      return
    }

    // Capture runs before Next's popstate listener. No new history entries or
    // router replacements are created, so Back/Forward keep their destinations.
    event.stopImmediatePropagation()
    const delta = destination.index - origin.index
    restore = { delta }
    window.history.go(-delta)
  }
  navigation.addEventListener('navigate', traverse, true)
  window.addEventListener('popstate', pop, true)
  return () => {
    navigation.removeEventListener('navigate', traverse, true)
    window.removeEventListener('popstate', pop, true)
  }
}
