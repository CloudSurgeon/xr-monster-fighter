import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { gamepadBridgePlugin } from './vite-gamepad-bridge.ts';

const disableSsl = process.env.VITE_DISABLE_SSL === '1';

export default defineConfig({
  plugins: disableSsl ? [gamepadBridgePlugin()] : [basicSsl(), gamepadBridgePlugin()],
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        controller: fileURLToPath(new URL('controller.html', import.meta.url)),
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
