import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';

import sitemap from '@astrojs/sitemap';

import tailwindcss from '@tailwindcss/vite';

import cloudflare from '@astrojs/cloudflare';

import { rehypeCodeTools } from './src/plugins/rehype-code-tools.mjs';
import { rehypeNormalizeHeadings } from './src/plugins/rehype-normalize-headings.mjs';
import responsiveImages from './src/integrations/responsive-images.mjs';
import photoLocator from './src/integrations/photo-locator.mjs';

// https://astro.build/config
export default defineConfig({
	site: 'https://luckyabner.com',
	integrations: [mdx(), sitemap(), responsiveImages(), photoLocator()],

	markdown: {
		rehypePlugins: [
			rehypeNormalizeHeadings,
			[rehypeCodeTools, { collapseAfter: 24 }],
		],
		shikiConfig: {
			theme: 'vitesse-dark',
		},
	},

	image: {
		domains: ['blog-images.luckyabner.top'],
	},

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
