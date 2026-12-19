<script lang="ts">
  import logo from '../../logo.svg';
  import type { Door } from '../../logic/words';

  // what somebody sees when the address opens nothing: why, and where the good one is
  const { title, why }: Door = $props();
</script>

<svelte:head><title>{title} · Verbaly Studio</title></svelte:head>

<main>
  <img src={logo} alt="Verbaly Studio" width="40" height="40" />
  <h1>{title}</h1>
  <p>{why}</p>
</main>

<style>
  main {
    display: grid;
    align-content: center;
    justify-items: start;
    gap: 14px;
    width: min(100% - 48px, 460px);
    min-height: 100%;
    margin: auto;
  }

  h1 {
    margin: 8px 0 0;
    font-size: 30px;
  }

  p {
    font-size: 16px;
  }
</style>
