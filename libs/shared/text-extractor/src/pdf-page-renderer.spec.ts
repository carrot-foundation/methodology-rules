import { S3Client } from '@aws-sdk/client-s3';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { renderPageAsImage } from 'unpdf';

import { renderSinglePagePdf } from './pdf-page-renderer';
import { UnreadableDocumentError } from './text-extraction.errors';

vi.mock('unpdf', async (importOriginal) => {
  const unpdf = await importOriginal<typeof import('unpdf')>();

  return { ...unpdf, renderPageAsImage: vi.fn(unpdf.renderPageAsImage) };
});

describe('renderSinglePagePdf', () => {
  const s3Client = new S3Client();
  const render = (bytes: Uint8Array) =>
    renderSinglePagePdf({ filePath: 'document.pdf' }, s3Client, bytes);

  it('should render a PDF page to PNG at 200 dpi', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([144, 72]);

    page.drawText('TEST PAGE', { size: 16, x: 12, y: 24 });

    const png = Buffer.from((await render(await pdf.save())) ?? []);

    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(400);
    expect(png.readUInt32BE(20)).toBe(200);

    const image = await loadImage(png);
    const context = createCanvas(image.width, image.height).getContext('2d');

    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);

    expect(data.some((value, index) => index % 4 === 0 && value < 128)).toBe(
      true,
    );
  });

  it('should skip multi-page PDFs', async () => {
    const pdf = await PDFDocument.create();

    pdf.addPage();
    pdf.addPage();

    await expect(render(await pdf.save())).resolves.toBeUndefined();
  });

  it.each([
    { dimensions: [4000, 72], limit: 'width' },
    { dimensions: [72, 4000], limit: 'height' },
    { dimensions: [1440, 1440], limit: 'pixel count' },
  ] as const)(
    'should skip PDFs exceeding the $limit limit',
    async ({ dimensions }) => {
      const pdf = await PDFDocument.create();

      pdf.addPage([...dimensions]);

      await expect(render(await pdf.save())).resolves.toBeUndefined();
      expect(renderPageAsImage).not.toHaveBeenCalled();
    },
  );

  it('should skip non-PDF bytes', async () => {
    await expect(render(new Uint8Array([1]))).resolves.toBeUndefined();
  });

  it('should discard a PNG over the Textract byte limit', async () => {
    const pdf = await PDFDocument.create();

    pdf.addPage();
    const renderBytes: (
      data: Uint8Array,
      page: number,
    ) => Promise<ArrayBuffer> = renderPageAsImage;

    vi.mocked(renderBytes).mockResolvedValueOnce(
      new ArrayBuffer(5 * 1024 * 1024 + 1),
    );

    await expect(render(await pdf.save())).resolves.toBeUndefined();
  });

  it('should classify a malformed PDF as unreadable', async () => {
    await expect(render(Buffer.from('%PDF-1.7\n'))).rejects.toBeInstanceOf(
      UnreadableDocumentError,
    );
  });

  it('should propagate unexpected native failures', async () => {
    const pdf = await PDFDocument.create();

    pdf.addPage();
    const error = new Error('Native module failed to load');

    vi.mocked(renderPageAsImage).mockRejectedValueOnce(error);

    await expect(render(await pdf.save())).rejects.toBe(error);
  });
});
