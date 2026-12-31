<script lang="ts">
  import icon from '../../src-tauri/icons/128x128@2x.png'
  let { size = 72 }: { size?: number } = $props()
</script>

<img src={icon} width={size} height={size} alt="" draggable="false" />
