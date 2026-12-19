import { SvelteComponent } from 'svelte';
import type { Verbaly } from 'verbaly';

export default class Nested extends SvelteComponent<{
  outer: Verbaly;
  preview: Verbaly;
}> {}
