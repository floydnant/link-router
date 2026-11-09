import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'link-router',
    description: 'Save links to your Notion destinations with tags, notes, and rich previews.',
    permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'notifications'],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Save to link-router',
      },
    },
  },
});
