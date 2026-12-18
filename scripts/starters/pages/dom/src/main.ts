import { bindDom } from 'verbaly';
import { switchLocale, verbaly } from 'verbaly/app';

bindDom(verbaly);
document.querySelector('[data-switch]')!.addEventListener('click', () => void switchLocale('es'));
