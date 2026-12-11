import { S3Client } from '@aws-sdk/client-s3';
import {
  type Block,
  DetectDocumentTextCommand,
  TextractClient,
} from '@aws-sdk/client-textract';
import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';

import type {
  TextExtractionInput,
  TextExtractionResult,
} from './text-extractor.types';

import { splitPdfPages } from './pdf-splitter.helpers';
import { downloadS3Object } from './s3-object.helpers';
import {
  getUnreadableDocumentError,
  TextractDeadlineError,
  UnreadableDocumentError,
} from './text-extraction.errors';
import {
  assertTextExtractionInput,
  assertTextExtractionResultRawText,
} from './text-extractor.validators';

const isUnsupportedDocumentException = (error: unknown): boolean => {
  /* v8 ignore next -- defensive: AWS SDK always throws Error objects */
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  return (error as { name?: string }).name === 'UnsupportedDocumentException';
};

interface TextractDeadline {
  check: () => void;
  signal: AbortSignal;
}

const withTextractDeadline = async (
  deadlineMs: number | undefined,
  extract: (deadline?: TextractDeadline) => Promise<TextExtractionResult>,
): Promise<TextExtractionResult> => {
  if (deadlineMs === undefined) {
    return extract();
  }

  const remainingMs = deadlineMs - Date.now();
  const error = new TextractDeadlineError();

  if (remainingMs <= 0) {
    throw error;
  }

  const controller = new AbortController();
  const deadline: TextractDeadline = {
    check: () => {
      if (Date.now() >= deadlineMs) {
        controller.abort(error);
      }

      controller.signal.throwIfAborted();
    },
    signal: controller.signal,
  };
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    controller.abort(error);
    reject(error);
  }, remainingMs);

  try {
    // Extraction includes stages such as PDF splitting that do not observe the signal.
    return await Promise.race([extract(deadline), promise]);
  } finally {
    clearTimeout(timer);
    // Extraction can settle after the cutoff before the timer gets its turn.
    deadline.check();
  }
};

export class TextractService {
  private readonly s3Client: S3Client;
  private readonly textractClient: TextractClient;

  constructor(textractClient?: TextractClient, s3Client?: S3Client) {
    this.textractClient = textractClient ?? new TextractClient();
    this.s3Client = s3Client ?? new S3Client();
  }

  async extractText(
    input: TextExtractionInput,
    localFileBytes?: Uint8Array,
  ): Promise<TextExtractionResult> {
    assertTextExtractionInput(input);

    const startTime = Date.now();
    const source = input.filePath ?? `s3://${input.s3Bucket}/${input.s3Key}`;

    try {
      return await withTextractDeadline(input.deadlineMs, (deadline) =>
        this.extractFromSource(input, localFileBytes, deadline),
      );
    } finally {
      const durationMs = Date.now() - startTime;

      logger.info(
        `Text extraction completed in ${(durationMs / 1000).toFixed(1)}s for ${source}`,
      );
    }
  }

  private async extractFromLocalFile(
    filePath: string,
    localFileBytes?: Uint8Array,
    deadline?: TextractDeadline,
  ): Promise<TextExtractionResult> {
    logger.debug(`Extracting text from local file: ${filePath}`);

    const fileBuffer = localFileBytes ?? (await readFile(filePath));

    const command = new DetectDocumentTextCommand({
      Document: {
        Bytes: fileBuffer,
      },
    });

    try {
      const response = await this.send(command, deadline);

      if (!response.Blocks) {
        throw new UnreadableDocumentError('No blocks returned from Textract');
      }

      const rawText = this.extractRawText(response.Blocks);
      const blocks = this.mapBlocks(response.Blocks);

      logger.debug(
        `Extracted ${blocks.length} blocks from local file: ${filePath}`,
      );

      return {
        blocks,
        rawText,
      };
    } catch (error) {
      if (isUnsupportedDocumentException(error)) {
        logger.info(
          `Sync extraction unsupported for ${filePath}, falling back to page splitting`,
        );

        return this.extractWithPageSplitting(fileBuffer, deadline);
      }

      logger.error(
        {
          err: error,
          filePath,
        },
        'Failed to extract text from local file',
      );
      throw error;
    }
  }

  private async extractFromS3(
    bucket: string,
    key: string,
    deadline?: TextractDeadline,
  ): Promise<TextExtractionResult> {
    logger.debug(`Extracting text from S3: s3://${bucket}/${key}`);

    const command = new DetectDocumentTextCommand({
      Document: {
        S3Object: {
          Bucket: bucket,
          Name: key,
        },
      },
    });

    try {
      const response = await this.send(command, deadline);

      if (!response.Blocks) {
        throw new UnreadableDocumentError('No blocks returned from Textract');
      }

      const rawText = this.extractRawText(response.Blocks);
      const blocks = this.mapBlocks(response.Blocks);

      logger.debug(
        `Extracted ${blocks.length} blocks from S3 object: s3://${bucket}/${key}`,
      );

      return {
        blocks,
        rawText,
      };
    } catch (error) {
      if (isUnsupportedDocumentException(error)) {
        logger.info(
          `Sync extraction unsupported for s3://${bucket}/${key}, falling back to page splitting`,
        );

        deadline?.check();

        const pdfBytes = await downloadS3Object(this.s3Client, bucket, key);

        return this.extractWithPageSplitting(pdfBytes, deadline);
      }

      logger.error(
        {
          bucket,
          err: error,
          key,
        },
        'Failed to extract text from S3 object',
      );
      throw error;
    }
  }

  private async extractFromSource(
    input: TextExtractionInput,
    localFileBytes?: Uint8Array,
    deadline?: TextractDeadline,
  ): Promise<TextExtractionResult> {
    if (input.filePath) {
      return this.extractFromLocalFile(
        input.filePath,
        localFileBytes,
        deadline,
      );
    }

    if (input.s3Bucket && input.s3Key) {
      return this.extractFromS3(input.s3Bucket, input.s3Key, deadline);
    }

    throw new Error(
      'Either filePath or both s3Bucket and s3Key must be provided',
    );
  }

  private extractRawText(blocks: Block[]): TextExtractionResult['rawText'] {
    const text = blocks
      .filter((block) => block.BlockType === 'LINE')
      .map((block) => block.Text ?? '')
      .join('\n')
      .trim();

    if (text.length === 0) {
      throw new UnreadableDocumentError(
        'No LINE blocks returned from Textract',
      );
    }

    return assertTextExtractionResultRawText(text);
  }

  private async extractWithPageSplitting(
    pdfBytes: Uint8Array,
    deadline?: TextractDeadline,
  ): Promise<TextExtractionResult> {
    deadline?.check();

    const pages = await splitPdfPages(pdfBytes);

    const pageResults = await Promise.allSettled(
      pages.map(async (pageBytes, index) => {
        logger.debug(`Extracting text from page ${index + 1}/${pages.length}`);

        const command = new DetectDocumentTextCommand({
          Document: { Bytes: pageBytes },
        });

        const response = await this.send(command, deadline);

        return response.Blocks ?? [];
      }),
    );

    const successfulPages: Block[][] = [];
    let unreadablePageError: Error | undefined;

    for (const result of pageResults) {
      if (result.status === 'fulfilled') {
        successfulPages.push(result.value);
      } else {
        const error: unknown = result.reason;
        const unreadableError = getUnreadableDocumentError(error);

        if (!unreadableError) {
          throw error;
        }

        unreadablePageError ??= unreadableError;
      }
    }

    if (unreadablePageError) {
      throw unreadablePageError;
    }

    const allBlocks = successfulPages.flat();

    logger.info(
      `Extracted ${allBlocks.length} blocks from ${pages.length} pages using parallel sync`,
    );

    const rawText = this.extractRawText(allBlocks);
    const blocks = this.mapBlocks(allBlocks);

    return { blocks, rawText };
  }

  private mapBlocks(blocks: Block[]): TextExtractionResult['blocks'] {
    return blocks.map((block) => {
      const result: TextExtractionResult['blocks'][number] = {
        id: block.Id ?? '',
      };

      if (block.Text !== undefined) {
        result.text = block.Text;
      }

      if (block.BlockType !== undefined) {
        result.blockType = block.BlockType;
      }

      if (block.Confidence !== undefined) {
        result.confidence = block.Confidence;
      }

      const bb = block.Geometry?.BoundingBox;

      if (
        bb?.Left !== undefined &&
        bb.Top !== undefined &&
        bb.Width !== undefined &&
        bb.Height !== undefined
      ) {
        result.boundingBox = {
          height: bb.Height,
          left: bb.Left,
          top: bb.Top,
          width: bb.Width,
        };
      }

      return result;
    });
  }

  private send(
    command: DetectDocumentTextCommand,
    deadline?: TextractDeadline,
  ) {
    deadline?.check();

    return this.textractClient.send(
      command,
      deadline && { abortSignal: deadline.signal },
    );
  }
}
