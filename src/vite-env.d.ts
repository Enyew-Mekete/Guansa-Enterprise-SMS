/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export const GlobalWorkerOptions: {
    workerSrc: string;
  };
  export function getDocument(src: {data: Uint8Array | ArrayBuffer}): {
    promise: Promise<{
      numPages: number;
      getPage(pageNumber: number): Promise<{
        getTextContent(): Promise<{
          items: Array<{str?: string; transform?: number[]; [key: string]: unknown}>;
        }>;
      }>;
    }>;
  };
  export const version: string;
}

declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url' {
  const src: string;
  export default src;
}
