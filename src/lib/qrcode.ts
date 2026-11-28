import QRCode from 'qrcode';

/**
 * Renderiza o código Pix (string "copia e cola") como QR em PNG data-URI.
 * A CSP libera `img-src data:`, então dá para embutir direto no <img>.
 */
export async function pixQrDataUrl(pixCode: string): Promise<string> {
  return QRCode.toDataURL(pixCode, {
    width: 256,
    margin: 1,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
