import { withThemeByDataAttribute } from '@storybook/addon-themes';
import type { Preview, ReactRenderer } from '@storybook/react-vite';
import './preview.css';

const preview: Preview = {
  parameters: { a11y: { test: 'error' }, layout: 'padded' },
  decorators: [
    withThemeByDataAttribute<ReactRenderer>({
      themes: { Clair: 'light', Sombre: 'dark' },
      defaultTheme: 'Clair',
      attributeName: 'data-theme',
      parentSelector: 'html',
    }),
  ],
};

export default preview;
