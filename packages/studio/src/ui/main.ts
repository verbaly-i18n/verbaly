import { mount } from 'svelte';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/outfit/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import App from './App.svelte';
import { serverApi } from './data/api';
import { Studio } from './data/studio.svelte';
import './css/tokens.css';
import './css/base.css';

// the token rides in the url the command printed, so the page can ask for its own state
const token = new URLSearchParams(location.search).get('t') ?? '';

async function boot(): Promise<void> {
  const target = document.getElementById('app')!;
  const api = serverApi(token);
  const { value, error } = await api.state();
  if (!value) {
    target.textContent = error ?? 'Studio sent no state';
    return;
  }
  mount(App, { target, props: { studio: new Studio(api, value) } });
}

void boot();
