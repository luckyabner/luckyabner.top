/// <reference types="astro/client" />

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Locals extends Runtime {}
}

interface CyberhomeKV {
  get<T = unknown>(key: string, type: "json"): Promise<T | null>;
  get(key: string, type?: "text"): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface Env {
  ASSETS: { fetch: typeof fetch };
  CYBERHOME_KV?: CyberhomeKV;
  AI_USAGE_SYNC_TOKEN?: string;
  STEAM_API_KEY?: string;
  APPLE_TEAM_ID?: string;
  APPLE_MUSIC_KEY_ID?: string;
  APPLE_MUSIC_PRIVATE_KEY?: string;
  APPLE_MUSIC_USER_TOKEN?: string;
}

interface ImportMetaEnv {
  readonly PUBLIC_CARTO_BASEMAPS_KEY?: string;
  readonly AI_USAGE_SYNC_TOKEN?: string;
  readonly STEAM_API_KEY?: string;
  readonly APPLE_TEAM_ID?: string;
  readonly APPLE_MUSIC_KEY_ID?: string;
  readonly APPLE_MUSIC_PRIVATE_KEY?: string;
  readonly APPLE_MUSIC_USER_TOKEN?: string;
}
