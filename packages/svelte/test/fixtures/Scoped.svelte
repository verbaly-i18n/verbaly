<script>
  import { scoped } from 'verbaly';
  import { provideVerbaly, useT } from '../../src/index';

  let { instance } = $props();

  // svelte-ignore state_referenced_locally
  provideVerbaly(instance);
  const t = useT();
  const nav = $derived(scoped($t, 'nav'));
</script>

<p>{nav('home')}</p>
