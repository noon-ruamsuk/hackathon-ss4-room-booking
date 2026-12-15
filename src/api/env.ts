// Worker environment types live with the store (the Durable Object needs them too); api imports them as types.
export type { AppEnv, OptionalSecrets } from '../store/env.ts';

export const APP_VERSION = '0.1.0';
