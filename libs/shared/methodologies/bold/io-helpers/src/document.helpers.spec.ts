import { NoSuchKey } from '@aws-sdk/client-s3';
import {
  type DocumentEntity,
  type DocumentLoaderService,
} from '@carrot-fndn/shared/document/loader';
import { stubDocumentEntity } from '@carrot-fndn/shared/document/loader/stubs';
import { stubDocument } from '@carrot-fndn/shared/methodologies/bold/testing';
import { type BoldDocument } from '@carrot-fndn/shared/methodologies/bold/types';
import { InvalidS3ObjectJsonError } from '@carrot-fndn/shared/s3-bucket';
import { faker } from '@faker-js/faker';
import { ZodError } from 'zod';

import { loadDocument } from './document.helpers';

const loaderService = {
  load: vi.fn(),
} as unknown as DocumentLoaderService;

describe('Document Helpers', () => {
  describe('loadDocument', () => {
    it('should return undefined if no key is provided', async () => {
      const key = undefined;

      const result = await loadDocument(loaderService, key);

      expect(result).toBe(undefined);
    });

    it('should return undefined if the provided key is an empty string', async () => {
      const key = '';

      const result = await loadDocument(loaderService, key);

      expect(result).toBe(undefined);
    });

    it('should return undefined if the loaded document is not a valid Document', async () => {
      const key = faker.string.uuid();

      vi.spyOn(loaderService, 'load').mockResolvedValueOnce(
        stubDocumentEntity() as DocumentEntity<BoldDocument>,
      );

      const result = await loadDocument(loaderService, key);

      expect(result).toBe(undefined);
    });

    it('should return the document', async () => {
      const key = faker.string.uuid();
      const document = stubDocument();

      vi.spyOn(loaderService, 'load').mockResolvedValueOnce(
        stubDocumentEntity({ document }),
      );

      const result = await loadDocument(loaderService, key);

      expect(result).toEqual(document);
    });

    it.each([
      new Error('Storage request timed out'),
      new Error('Storage read failed', {
        cause: new SyntaxError('Unable to decode storage response'),
      }),
      'Unexpected document storage error',
    ])(
      'should propagate unexpected document loader errors (%s)',
      async (error) => {
        vi.spyOn(loaderService, 'load').mockRejectedValueOnce(error);

        await expect(loadDocument(loaderService, 'test-document')).rejects.toBe(
          error,
        );
      },
    );

    it('should recognize a malformed document error from the loader directly', async () => {
      vi.spyOn(loaderService, 'load').mockRejectedValueOnce(
        new InvalidS3ObjectJsonError(new SyntaxError('Malformed JSON')),
      );

      await expect(
        loadDocument(loaderService, 'test-document'),
      ).resolves.toBeUndefined();
    });

    it.each([
      new NoSuchKey({ $metadata: {}, message: 'Document key does not exist' }),
      new InvalidS3ObjectJsonError(new SyntaxError('Malformed JSON')),
      new ZodError([]),
    ])(
      'should return undefined when the document is missing or malformed (%s)',
      async (cause) => {
        vi.spyOn(loaderService, 'load').mockRejectedValueOnce(
          new Error('Unable to load document', { cause }),
        );

        await expect(
          loadDocument(loaderService, 'test-document'),
        ).resolves.toBeUndefined();
      },
    );

    it('should accept null address fields and normalize them to undefined', async () => {
      const key = faker.string.uuid();
      const baseDocument = stubDocument();
      const documentWithNulls = {
        ...baseDocument,
        externalEvents: baseDocument.externalEvents?.map((event) => ({
          ...event,
          address: {
            ...event.address,
            latitude: null,
            longitude: null,
            neighborhood: null,
            zipCode: null,
          },
        })),
        primaryAddress: {
          ...baseDocument.primaryAddress,
          latitude: null,
          longitude: null,
          neighborhood: null,
          zipCode: null,
        },
      } as unknown as BoldDocument;

      vi.spyOn(loaderService, 'load').mockResolvedValueOnce(
        stubDocumentEntity({ document: documentWithNulls }),
      );

      const result = await loadDocument(loaderService, key);

      expect(result).toBeDefined();
      expect(result?.primaryAddress).toMatchObject({
        latitude: undefined,
        longitude: undefined,
        neighborhood: undefined,
        zipCode: undefined,
      });

      for (const event of result?.externalEvents ?? []) {
        expect(event.address).toMatchObject({
          latitude: undefined,
          longitude: undefined,
          neighborhood: undefined,
          zipCode: undefined,
        });
      }
    });

    it('should accept a null participant businessName and normalize it to undefined', async () => {
      const key = faker.string.uuid();
      const baseDocument = stubDocument();
      const documentWithNulls = {
        ...baseDocument,
        externalEvents: baseDocument.externalEvents?.map((event) => ({
          ...event,
          participant: {
            ...event.participant,
            businessName: null,
          },
        })),
        primaryParticipant: {
          ...baseDocument.primaryParticipant,
          businessName: null,
        },
      } as unknown as BoldDocument;

      vi.spyOn(loaderService, 'load').mockResolvedValueOnce(
        stubDocumentEntity({ document: documentWithNulls }),
      );

      const result = await loadDocument(loaderService, key);

      expect(result).toBeDefined();
      expect(result?.primaryParticipant).toMatchObject({
        businessName: undefined,
      });

      for (const event of result?.externalEvents ?? []) {
        expect(event.participant).toMatchObject({ businessName: undefined });
      }
    });
  });
});
