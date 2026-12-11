import {
  BoldApprovedExceptionType,
  BoldAttributeName,
  BoldDocumentCategory,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { NonEmptyStringSchema } from '@carrot-fndn/shared/types';
import { z } from 'zod';

import type {
  ApprovedAddressEquivalenceException,
  GpsLatitudeApprovedException,
  GpsLongitudeApprovedException,
} from './geolocation-and-address-precision.types';

import { APPROVED_ADDRESS_EQUIVALENCE_ATTRIBUTE_NAME } from './geolocation-and-address-precision.constants';

const GpsLatitudeApprovedExceptionSchema = z.object({
  'Attribute Location': z.object({
    Asset: z.object({
      Category: z.literal(BoldDocumentCategory.MASS_ID),
    }),
    Event: z.union([
      z.literal(BoldDocumentEventName.DROP_OFF),
      z.literal(BoldDocumentEventName.PICK_UP),
    ]),
  }),
  'Attribute Name': z.literal(BoldAttributeName.CAPTURED_GPS_LATITUDE),
  'Exception Type': z.literal(BoldApprovedExceptionType.MANDATORY_ATTRIBUTE),
  Reason: NonEmptyStringSchema,
  'Valid Until': z.string().optional(),
});

const GpsLongitudeApprovedExceptionSchema = z.object({
  'Attribute Location': z.object({
    Asset: z.object({
      Category: z.literal(BoldDocumentCategory.MASS_ID),
    }),
    Event: z.union([
      z.literal(BoldDocumentEventName.DROP_OFF),
      z.literal(BoldDocumentEventName.PICK_UP),
    ]),
  }),
  'Attribute Name': z.literal(BoldAttributeName.CAPTURED_GPS_LONGITUDE),
  'Exception Type': z.literal(BoldApprovedExceptionType.MANDATORY_ATTRIBUTE),
  Reason: NonEmptyStringSchema,
  'Valid Until': z.string().optional(),
});

export const isGpsLatitudeApprovedException = (
  input: unknown,
): input is GpsLatitudeApprovedException =>
  GpsLatitudeApprovedExceptionSchema.safeParse(input).success;

export const isGpsLongitudeApprovedException = (
  input: unknown,
): input is GpsLongitudeApprovedException =>
  GpsLongitudeApprovedExceptionSchema.safeParse(input).success;

const ApprovedAddressEquivalenceExceptionSchema = z.object({
  'Approved Address': NonEmptyStringSchema,
  'Attribute Location': z.object({
    Asset: z.object({
      Category: z.literal(BoldDocumentCategory.MASS_ID),
    }),
    Event: z.literal(BoldDocumentEventName.DROP_OFF),
  }),
  'Attribute Name': z.literal(APPROVED_ADDRESS_EQUIVALENCE_ATTRIBUTE_NAME),
  'Exception Type': z.literal(
    BoldApprovedExceptionType.APPROVED_ADDRESS_EQUIVALENCE,
  ),
  Reason: NonEmptyStringSchema,
  'Valid Until': z.string().optional(),
});

export const isApprovedAddressEquivalenceException = (
  input: unknown,
): input is ApprovedAddressEquivalenceException =>
  ApprovedAddressEquivalenceExceptionSchema.safeParse(input).success;
