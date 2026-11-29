import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    // Fixes the unpacked id (bpcbfigggekpkcpdmcopijkaiecdcpec), used in the sign-in redirect
    // allowlist. This public key is not publisher authentication. Verify the Store-assigned
    // id before publishing; the private signing key is kept outside the repository.
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnLLHdO/POz57K7yzv0Iy9cEc+utfxkSA3bKiTWjEwgrXt3XlBUJV1WLUWehTKGyjR6oy2tz8HEAHLanF5UeNgLIj3ZfZQmcdL/okIO9aNTF0R2QCm+Xt1nkgabYmq6r+MGRpVtvd7WOQefkoHXQjdbKojE81/ZUQrUPnU909ORRnQ7jAE5SWNVQkdbEQ4u/tLGN32Bv/OAsj8EdttVofkx3nF5LHb1tKuuggcHxPQk6UoBUGQ0ZVUe4YIJb3b6tvMZE5TOizmGGLhhfN7MsR0xDoRlTWkY5I+7gcQo3qPF43uwPdamkREdwYsZrTSGPiPki3WzpLXmL7BfenBYQ8vwIDAQAB',
    name: 'link-router',
    description: 'Save links to your Notion destinations with tags, notes, and rich previews.',
    permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'notifications', 'identity'],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Save to link-router',
      },
    },
  },
});
