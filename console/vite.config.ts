import { defineConfig } from 'vite';
import tailwind from '@tailwindcss/vite';
export default defineConfig({ publicDir: false, plugins: [tailwind()], build: { modulePreload: false } });
