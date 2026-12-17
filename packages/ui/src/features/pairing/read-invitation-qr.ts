import { Capacitor } from "@capacitor/core";

type Detector = new (options: { formats: string[] }) => {
  detect(image: ImageBitmap | HTMLVideoElement): Promise<{ rawValue: string }[]>;
};

export async function readInvitationQr(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  try {
    return await readQrFrame(image, image.width, image.height);
  } finally {
    image.close();
  }
}

export async function readQrFrame(
  image: ImageBitmap | HTMLVideoElement,
  sourceWidth: number,
  sourceHeight: number,
): Promise<string> {
  const BarcodeDetector = (globalThis as { BarcodeDetector?: Detector }).BarcodeDetector;
  // Some Android WebViews expose BarcodeDetector but cannot complete detection.
  if (BarcodeDetector && Capacitor.getPlatform() !== "android") {
    try {
      const [result] = await new BarcodeDetector({ formats: ["qr_code"] }).detect(image);
      if (result?.rawValue) return result.rawValue;
    } catch {
      // Use the bundled decoder if Chromium cannot supply a QR detector.
    }
  }

  const { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } = await import("@zxing/library");
  const scale = Math.min(1, 1600 / Math.max(sourceWidth, sourceHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image decoding is unavailable.");
  const { width, height } = canvas;
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const luminance = new Uint8ClampedArray(width * height);
  for (let index = 0; index < luminance.length; index++) {
    const offset = index * 4;
    luminance[index] = (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) / 4;
  }
  const source = new RGBLuminanceSource(luminance, width, height);
  const reader = new QRCodeReader();
  try {
    return reader.decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
  } catch {
    return reader.decode(new BinaryBitmap(new HybridBinarizer(source.invert()))).getText();
  }
}
