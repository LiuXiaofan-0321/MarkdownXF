/** iOS 的网页视图没有右键事件，长按时补发一个，菜单逻辑就不必写两遍 */
export function longPress() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let x = 0
  let y = 0
  let fired = false
  const stop = () => clearTimeout(timer)
  document.addEventListener('touchstart', (e) => {
    stop()
    fired = false
    const t = e.touches[0]!
    const el = e.target as HTMLElement
    if (e.touches.length > 1 || el.closest('input, textarea, .cm-content, .reader')) return
    x = t.clientX
    y = t.clientY
    timer = setTimeout(() => {
      fired = !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
    }, 460)
  }, { passive: true })
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0]!
    if (Math.hypot(t.clientX - x, t.clientY - y) > 9) stop()
  }, { passive: true })
  document.addEventListener('touchcancel', stop)
  // 长按已经弹出菜单，松手时不再当成点击
  document.addEventListener('touchend', (e) => {
    stop()
    if (fired) e.preventDefault()
  }, { passive: false })
}
