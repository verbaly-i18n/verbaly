import { createVerbaly } from 'verbaly';
import { expect, it } from 'vitest';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { Trans, useLocale, useT, verbalyPlugin } from '../src/index';

// Proved able to fail by subscribing on a server too: every request left one more listener.
it('leaves nothing behind on an instance a server shares between requests', async () => {
  const v = createVerbaly({ locale: 'en', messages: { en: { hi: 'Hi <b>you</b>' } } });
  let live = 0;
  const { subscribe } = v;
  v.subscribe = (listener) => {
    live += 1;
    const stop = subscribe(listener);
    return () => {
      live -= 1;
      stop();
    };
  };
  const Page = {
    setup() {
      const t = useT();
      const locale = useLocale();
      return () => h('p', [t('hi' as never), locale.value, h(Trans, { id: 'hi' })]);
    },
  };
  for (let i = 0; i < 5; i += 1) {
    const html = await renderToString(createSSRApp(Page).use(verbalyPlugin(v)));
    expect(html).toContain('Hi <b>you</b>');
  }
  expect(live).toBe(0);
});
