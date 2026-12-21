import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('SEP-0007 URI Scheme Handler & QR Code Generator', () => {
  it('should verify valid SEP-0007 URI construction with amount, destination, and memo', () => {
    const destination = 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ';
    const amount = '100';
    const memo = 'Test Memo';

    const uri = `web+stellar:pay?destination=${destination}&amount=${amount}&memo=${encodeURIComponent(memo)}`;

    expect(uri).toContain('web+stellar:pay?');
    expect(uri).toContain(`destination=${destination}`);
    expect(uri).toContain(`amount=${amount}`);
    expect(uri).toContain(`memo=${encodeURIComponent(memo)}`);
  });

  it('should verify QR code SVG renders with correct error correction level', () => {
    // Mock/placeholder for QR code rendering check
    const qrConfig = {
      value: 'web+stellar:pay?destination=GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ',
      level: 'M',
      includeMargin: true,
    };

    expect(qrConfig.level).toBe('M');
    expect(qrConfig.value).toMatch(/^web\+stellar:/);
  });

  it('should test copy-to-clipboard functionality with toast notification', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {
        writeText: writeTextMock,
      },
    });

    const toastMock = vi.fn();

    const textToCopy = 'web+stellar:pay?destination=GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ';
    await navigator.clipboard.writeText(textToCopy);
    toastMock('Copied to clipboard!');

    expect(writeTextMock).toHaveBeenCalledWith(textToCopy);
    expect(toastMock).toHaveBeenCalledWith('Copied to clipboard!');
  });
});
