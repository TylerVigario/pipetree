declare module "libheif-js" {
  interface DisplayData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  }

  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(displayData: DisplayData, callback: (result: DisplayData) => void): void;
  }

  interface HeifDecoderClass {
    new (): HeifDecoderInstance;
  }

  interface HeifDecoderInstance {
    decode(buffer: Buffer | Uint8Array | ArrayBuffer): HeifImage[];
  }

  const libheif: {
    HeifDecoder: HeifDecoderClass;
  };

  export default libheif;
}
