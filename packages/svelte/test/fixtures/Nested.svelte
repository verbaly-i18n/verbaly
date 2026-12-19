<script>
  import { provideVerbaly } from '../../src/index';
  import Hooks from './Hooks.svelte';

  let { outer, preview } = $props();
  // svelte-ignore state_referenced_locally
  provideVerbaly(outer);
</script>

<Hooks instance={preview} />
