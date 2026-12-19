<script>
  import { onNavigate } from '$app/navigation';
  import { provideVerbaly } from '@verbaly/svelte';
  import { verbalyNavigate } from '@verbaly/sveltekit';
  import { locales, routing } from 'verbaly/app';

  let { data, children } = $props();
  // svelte-ignore state_referenced_locally
  provideVerbaly(data.verbaly);
  onNavigate(verbalyNavigate({ locales, routing }));
</script>

{@render children()}
