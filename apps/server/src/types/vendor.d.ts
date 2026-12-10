// Minimal typings for untyped dependencies.
declare module 'bmp-js' {
  const bmp: { decode(buffer: Buffer): { width: number; height: number; data: Buffer } };
  export default bmp;
}

declare module 'heic-decode' {
  function decode(options: { buffer: Buffer | ArrayBuffer }): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  export default decode;
}
