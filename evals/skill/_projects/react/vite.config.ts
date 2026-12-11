import react from '@vitejs/plugin-react';
import { verbaly } from '@verbaly/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [react(), verbaly()] });
