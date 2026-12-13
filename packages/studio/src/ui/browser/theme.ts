// Studio follows your system until you press the icon, and then it remembers what you chose.
export type Theme = 'light' | 'dark';
export type Choice = Theme | 'system';

const KEY = 'verbaly-studio-theme';

export const otherTheme = (theme: Theme): Theme => (theme === 'dark' ? 'light' : 'dark');

export const themeOf = (choice: Choice, system: Theme): Theme =>
  choice === 'system' ? system : choice;

// choosing what your system already says hands the theme back to it, so no third option is needed
export const choose = (theme: Theme, system: Theme): Choice =>
  theme === system ? 'system' : theme;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// a browser can refuse its storage: the icon still works, and only the memory is lost
export function readChoice(store: () => Store): Choice {
  try {
    const held = store().getItem(KEY);
    return held === 'light' || held === 'dark' ? held : 'system';
  } catch {
    return 'system';
  }
}

export function saveChoice(store: () => Store, choice: Choice): void {
  try {
    if (choice === 'system') store().removeItem(KEY);
    else store().setItem(KEY, choice);
  } catch {
    // nothing to tell anybody: the theme changed, which is what was asked
  }
}
