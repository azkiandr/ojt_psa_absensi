interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*.png' {
  const imageUrl: string;
  export default imageUrl;
}

declare module '*.css';

declare module '*?url' {
  const assetUrl: string;
  export default assetUrl;
}
