import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import cloudflare from '@astrojs/cloudflare';
import photoLocator from './src/integrations/photo-locator.mjs';
import appleMusicAuth from './src/integrations/apple-music-auth.mjs';

// https://astro.build/config
export default defineConfig({
	site: 'https://luckyabner.com',
	prefetch: {
		defaultStrategy: 'hover',
	},
	integrations: [sitemap(), photoLocator(), appleMusicAuth()],

	vite: {
		plugins: [tailwindcss()],
		// PhotoSwipe is already ESM; avoid stale dev pre-bundle URLs on first click.
		optimizeDeps: { exclude: ['photoswipe'] },
	},

	adapter: cloudflare({
		imageService: 'compile',
		platformProxy: {
			enabled: true,
		},
	}),
});
