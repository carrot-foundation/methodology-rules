import type {
  AnyObject,
  DateTime,
  InboundDocument,
  NonEmptyString,
} from '@carrot-fndn/shared/types';

export interface ApiDocumentCreateDto extends Omit<
  AuditApiDocumentPrimitiveEntity,
  'createdAt' | 'id' | 'versionDate'
> {
  parts?: AuditApiDocumentPartEntity[] | undefined;
  versionDate: DateTime;
}

export interface AuditApiDocumentPartEntity<T extends AnyObject = AnyObject> {
  part: T;
  partId: NonEmptyString;
  path: NonEmptyString;
}

export interface AuditApiDocumentPrimitiveEntity {
  createdAt: DateTime;
  deduplicationId: NonEmptyString;
  document: InboundDocument;
  documentId: string;
  versionDate: DateTime;
}
