/**
 * Trims transparent whitespace around a SignatureCanvas without depending on external
 * `trim-canvas` (whose CJS/ESM export breaks under Next.js/Webpack) and scales down
 * oversized Retina canvases so the PNG payload stays compact and fast to upload.
 */
export function exportSignaturePng(sigCanvasRef: { current?: any }, maxWidth = 900): string {
  const instance = sigCanvasRef.current;
  if (!instance) {
    throw new Error('Area tanda tangan belum siap. Muat ulang halaman lalu coba lagi.');
  }
  if (typeof instance.isEmpty === 'function' && instance.isEmpty()) {
    throw new Error('Tanda tangan wajib diisi.');
  }

  const rawCanvas: HTMLCanvasElement | undefined =
    typeof instance.getCanvas === 'function' ? instance.getCanvas() : undefined;

  if (!rawCanvas) {
    throw new Error('Kanvas tanda tangan tidak ditemukan.');
  }

  try {
    const ctx = rawCanvas.getContext('2d');
    const width = rawCanvas.width;
    const height = rawCanvas.height;

    if (!ctx || width <= 0 || height <= 0) {
      return rawCanvas.toDataURL('image/png');
    }

    const imgData = ctx.getImageData(0, 0, width, height).data;
    let top = height;
    let bottom = -1;
    let left = width;
    let right = -1;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = imgData[(y * width + x) * 4 + 3];
        if (alpha > 0) {
          if (y < top) top = y;
          if (y > bottom) bottom = y;
          if (x < left) left = x;
          if (x > right) right = x;
        }
      }
    }

    if (bottom < top || right < left) {
      return rawCanvas.toDataURL('image/png');
    }

    const padding = 12;
    const sx = Math.max(0, left - padding);
    const sy = Math.max(0, top - padding);
    const sw = Math.min(width - sx, right - left + 1 + padding * 2);
    const sh = Math.min(height - sy, bottom - top + 1 + padding * 2);

    const scale = sw > maxWidth ? maxWidth / sw : 1;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = Math.max(1, Math.round(sw * scale));
    outCanvas.height = Math.max(1, Math.round(sh * scale));

    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      return rawCanvas.toDataURL('image/png');
    }

    outCtx.drawImage(rawCanvas, sx, sy, sw, sh, 0, 0, outCanvas.width, outCanvas.height);
    return outCanvas.toDataURL('image/png');
  } catch {
    return rawCanvas.toDataURL('image/png');
  }
}
