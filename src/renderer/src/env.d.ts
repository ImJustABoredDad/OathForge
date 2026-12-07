/// <reference types="vite/client" />

import type { Api } from '@shared/ipc'

declare global {
  interface Window {
    /** Set up by src/preload/index.ts. */
    api: Api
  }
}
