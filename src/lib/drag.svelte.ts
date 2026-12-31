import { mobile, type Note } from './api'
import { app } from './app.svelte'

/** 把笔记拖到侧栏里的任意文件夹 */
class Drag {
  ghost = $state.raw<{ x: number; y: number; title: string } | null>(null)
  get active() { return !!this.ghost }

  press(e: PointerEvent, n: Note) {
    if (e.button !== 0 || mobile || e.pointerType === 'touch' || !app.noteOf(n.path)) return
    const { clientX: x, clientY: y } = e
    let target: HTMLElement | null = null
    const move = (m: PointerEvent) => {
      if (!this.ghost && Math.hypot(m.clientX - x, m.clientY - y) < 7) return
      this.ghost = { x: m.clientX, y: m.clientY, title: n.title }
      const over = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-root]') ?? null
      if (over === target) return
      target?.classList.remove('drop')
      target = over
      target?.classList.add('drop')
    }
    const end = (u: Event) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      target?.classList.remove('drop')
      if (this.ghost && target && u.type === 'pointerup') void app.move(n.path, target.dataset.root!, target.dataset.folder!)
      // 松手后的点击不能当成打开
      setTimeout(() => (this.ghost = null))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
}
export const drag = new Drag()
