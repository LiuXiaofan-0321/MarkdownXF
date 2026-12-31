<script lang="ts">
  let { checked = $bindable(), label }: { checked: boolean; label: string } = $props()
</script>

<button role="switch" aria-checked={checked} aria-label={label} onclick={() => (checked = !checked)}><i></i></button>

<style>
  button { flex: none; width: 40px; height: 24px; padding: 2px; border-radius: 12px; background: var(--fill-2); box-shadow: inset 0 0 0 0.5px var(--line); transition: background 0.25s; }
  button[aria-checked='true'] { background: var(--green); }
  i { display: block; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), 0 0 1px rgba(0, 0, 0, 0.3); transition: transform 0.32s var(--spring), width 0.2s; }
  button:active i { width: 24px; }
  button[aria-checked='true'] i { transform: translateX(16px); }
  button[aria-checked='true']:active i { transform: translateX(12px); }
</style>
