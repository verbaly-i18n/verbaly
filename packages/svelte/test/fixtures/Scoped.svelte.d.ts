import { SvelteComponent } from 'svelte';
import type { Verbaly } from 'verbaly';

export default class Scoped extends SvelteComponent<{
  instance: Verbaly;
}> {}
