/// <reference types="astro/client" />

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Locals extends Runtime {}
}

interface Env {
  ASSETS: { fetch: typeof fetch };
}

interface ImportMetaEnv {
  readonly PUBLIC_CARTO_BASEMAPS_KEY?: string;
}
