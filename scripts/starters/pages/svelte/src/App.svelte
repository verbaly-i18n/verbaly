<script lang="ts">
  import { useLocale, useT } from '@verbaly/svelte';
  import Trans from '@verbaly/svelte/Trans.svelte';

  const t = useT();
  const locale = useLocale();
  const name = 'Ada';
  const count = 2;
  const total = 1234.5;
  const days = -1;
</script>

<main>
  <h1>{$t`Welcome back`}</h1>
  <p>{$t`Hello ${name}`}</p>
  <p>{$t`You have {${count} | one: # message | other: # messages}`}</p>
  <p>{$t`Total: {${total}:currency/EUR}`}</p>
  <p>{$t`Updated {${days}:relative/day}`}</p>
  <p>{$t('guests', { count: 3 })}</p>
  <p><Trans id="agree" links={{ terms: '/terms' }} /></p>
  <button data-switch onclick={() => locale.set('es')}>es</button>
</main>
