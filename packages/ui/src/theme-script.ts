export const THEME_STORAGE_KEY = 'fanours.theme';

export type ThemePreference = 'light' | 'dark' | 'auto';

/** À insérer inline dans <head>, avant l'hydratation, pour éviter le flash de thème. */
export const THEME_SCRIPT = `(function(){var d=document.documentElement,t='auto';
try{var s=localStorage.getItem('${THEME_STORAGE_KEY}');if(s==='light'||s==='dark')t=s;}catch(e){}
if(t==='auto')t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
d.setAttribute('data-theme',t);})();`;
