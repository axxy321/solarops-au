/**
 * Barcode/QR serial capture hook.
 *
 * Uses the browser BarcodeDetector API where available (Chrome/Android).
 * Where it is not available this reports unsupported truthfully — it never
 * invents a serial number. OCR is not implemented.
 */

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function barcodeScanningSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.BarcodeDetector === 'function' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

export async function scanBarcodeOnce(timeoutMs = 30_000): Promise<string> {
  if (!barcodeScanningSupported()) {
    throw new Error(
      'Barcode scanning is not supported in this browser. Type the serial number exactly as printed.'
    );
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' },
    audio: false,
  });
  const video = document.createElement('video');
  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  try {
    await video.play();
    const detector = new window.BarcodeDetector!({
      formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix'],
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const codes = await detector.detect(video);
      const value = codes.find((c) => c.rawValue?.trim())?.rawValue?.trim();
      if (value) return value.toUpperCase();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('No barcode detected. Try again or type the serial number.');
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
}
