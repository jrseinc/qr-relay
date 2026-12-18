// Not in TypeScript's DOM lib yet: https://developer.mozilla.org/docs/Web/API/BarcodeDetector
declare global {
  class BarcodeDetector {
    constructor(opts: { formats: string[] })
    static getSupportedFormats(): Promise<string[]>
    detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>
  }
}
export {}
