<script lang="ts">
  import { frame, native } from '../lib/api'
  let max = $state(false)
  frame.onMaximize((m) => (max = m))
</script>

{#if native}
  <div class="controls no-print">
    <button aria-label="最小化" onclick={frame.minimize}><svg viewBox="0 0 10 10"><path d="M0 5.5h10" /></svg></button>
    <button aria-label={max ? '还原' : '最大化'} onclick={frame.toggleMaximize}>
      {#if max}<svg viewBox="0 0 10 10"><rect x=".5" y="2.5" width="7" height="7" rx="1.2" /><path d="M2.5 2.5V1.7A1.2 1.2 0 0 1 3.7.5h4.6a1.2 1.2 0 0 1 1.2 1.2v4.6a1.2 1.2 0 0 1-1.2 1.2h-.8" /></svg>
      {:else}<svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" rx="1.5" /></svg>{/if}
    </button>
    <button class="close" aria-label="关闭" onclick={frame.close}><svg viewBox="0 0 10 10"><path d="m.5.5 9 9m0-9-9 9" /></svg></button>
  </div>
{/if}

<style>
  .controls { position: fixed; top: 0; right: 0; z-index: 40; display: flex; }
  button { display: grid; place-items: center; width: 46px; height: 38px; color: var(--text); transition: background 0.12s; }
  button:hover { background: var(--fill-2); }
  .close:hover { background: #e81123; color: #fff; }
  svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1; }
</style>
