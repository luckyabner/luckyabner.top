/// <reference types="astro/client" />

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Locals extends Runtime {}
}

interface Env {
  ASSETS: { fetch: typeof fetch };
  APPLE_TEAM_ID?: string;
  APPLE_MUSIC_KEY_ID?: string;
  APPLE_MUSIC_PRIVATE_KEY?: string;
  APPLE_MUSIC_USER_TOKEN?: string;
}

interface ImportMetaEnv {
  readonly PUBLIC_CARTO_BASEMAPS_KEY?: string;
  readonly APPLE_TEAM_ID?: string;
  readonly APPLE_MUSIC_KEY_ID?: string;
  readonly APPLE_MUSIC_PRIVATE_KEY?: string;
  readonly APPLE_MUSIC_USER_TOKEN?: string;
}
