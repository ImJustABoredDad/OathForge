/// <reference types="electron-vite/node" />

/** A file's text, bundled into the build (Vite's ?raw imports). */
declare module '*?raw' {
  const text: string
  export default text
}
