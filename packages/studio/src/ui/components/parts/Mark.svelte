<script lang="ts">
  import type { Kind } from '../../logic/work';

  // each kind has a shape of its own, so the ladder reads in grey and to a colourblind eye
  const { kind, plain = false }: { kind: Kind; plain?: boolean } = $props();

  const SHAPE: Record<Kind, string> = {
    broken: 'M8 3.2v5.6M8 12.2v.1',
    missing: 'M8 12.4V4M4.4 7.4 8 3.8l3.6 3.6',
    outdated: 'M8 4.4V8l2.6 1.7M2.8 8a5.2 5.2 0 1 0 1.7-3.8M4.6 2v2.4H7',
    look: 'M1.9 8S4.1 4 8 4s6.1 4 6.1 4-2.2 4-6.1 4-6.1-4-6.1-4ZM8 9.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z',
    unread: 'M2.4 9c1.3-2 2.5-2 3.8 0s2.5 2 3.8 0 2.4-2 3.6 0',
    agent:
      'm4.8 5.8 2.3 2.3 4.4-4.7M2.6 12.5c1.2-1.5 2.4-1.5 3.6 0s2.4 1.5 3.6 0 2.4-1.5 3.6 0',
    ready: 'm3.6 8.4 2.9 2.9 6-6.6',
  };
</script>

<span class={['mark', { plain }]} data-kind={kind} aria-hidden="true">
  <svg
    viewBox="0 0 16 16"
    width="15"
    height="15"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d={SHAPE[kind]} />
  </svg>
</span>

<style>
  .mark {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 7px;
    background: var(--kind-tint);
    color: var(--kind);
  }

  .plain {
    width: 16px;
    height: 16px;
    background: none;
  }
</style>
