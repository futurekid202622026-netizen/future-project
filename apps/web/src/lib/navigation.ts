/** Allows an active editor to defer a navigation until its draft is handled. */
export function requestNavigation(proceed: () => void): void {
  const event = new CustomEvent('fk:before-navigation', { cancelable: true, detail: { proceed } })
  if (window.dispatchEvent(event)) proceed()
}
