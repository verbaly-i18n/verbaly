import { mount } from 'svelte';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/outfit/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import App from './App.svelte';
import { readChoice, themeOf } from './browser/theme';
import Door from './components/screens/Door.svelte';
import { serverApi } from './data/api';
import { Studio } from './data/studio.svelte';
import { doorOf } from './logic/words';
import './css/tokens.css';
import './css/base.css';

// the token rides in the url the command printed, so the page can ask for its own state
const token = new URLSearchParams(location.search).get('t') ?? '';

async function boot(): Promise<void> {
  const target = document.getElementById('app')!;
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = themeOf(
    readChoice(() => localStorage),
    system,
  );
  const api = serverApi(token);
  const { value, status, error } = await api.state();
  if (!value) {
    mount(Door, { target, props: doorOf(status, token, error) });
    return;
  }
  mount(App, { target, props: { studio: new Studio(api, value) } });
}

void boot();
