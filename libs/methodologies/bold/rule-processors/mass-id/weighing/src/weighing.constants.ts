import {
  BoldAttachmentLabel,
  BoldAttributeName,
  BoldContainerType,
  BoldDocumentEventName,
  BoldScaleType,
  BoldVehicleType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { DocumentEventAttributeFormat } from '@carrot-fndn/shared/types';

const { TRANSPORT_MANIFEST, WEIGHING } = BoldDocumentEventName;
const {
  CONTAINER_CAPACITY,
  CONTAINER_QUANTITY,
  CONTAINER_TYPE,
  DESCRIPTION,
  GROSS_WEIGHT,
  SCALE_TYPE,
  SCALE_VALIDATION: SCALE_ACCREDITATION,
  TARE,
  VEHICLE_LICENSE_PLATE,
  WEIGHING_CAPTURE_METHOD,
} = BoldAttributeName;
const { TRUCK } = BoldVehicleType;

export const NET_WEIGHT_CALCULATION_TOLERANCE = 0.1;

const supportedFormats = Object.values(DocumentEventAttributeFormat).join(', ');

export const PASSED_RESULT_COMMENTS = {
  PASSED_WITH_CONTAINER_QUANTITY_EXCEPTION: (originalPassMessage: string) =>
    `${originalPassMessage} The omission of the "${CONTAINER_QUANTITY}" is permitted under an approved exception granted to this recycler for the duration of the accreditation period.`,
  PASSED_WITH_EXCEPTION: (originalPassMessage: string) =>
    `${originalPassMessage} The omission of the "${CONTAINER_CAPACITY}" is permitted under an approved exception granted to this recycler for the duration of the accreditation period.`,
  PASSED_WITH_SCALE_TICKET_EXCEPTION: (originalPassMessage: string) =>
    `${originalPassMessage} The omission of the "${BoldAttachmentLabel.WEIGHING_TICKET}" attachment is permitted under an approved exception granted to this recycler for this waste generator.`,
  PASSED_WITH_SCALE_TICKET_VALIDATION: (originalPassMessage: string) =>
    `${originalPassMessage} Scale ticket validation was successful.`,
  PASSED_WITH_TARE_EXCEPTION: (originalPassMessage: string) =>
    `${originalPassMessage} The omission of the "${TARE}" is permitted under an approved exception granted to this recycler for the duration of the accreditation period.`,
  SINGLE_STEP: `The weighing event was captured as a single-step process, and all required attributes are valid.`,
  TRANSPORT_MANIFEST: `The "${WEIGHING}" event was captured from the "${TRANSPORT_MANIFEST}", and all required attributes are valid.`,
  TWO_STEP: `The "${WEIGHING}" event was captured in two steps, and all required attributes are valid.`,
} as const;

export const INVALID_RESULT_COMMENTS = {
  CONTAINER_CAPACITY_FORMAT: `The "${CONTAINER_CAPACITY}" format must be one of the supported formats: ${supportedFormats}.`,
  CONTAINER_QUANTITY: `The "${CONTAINER_QUANTITY}" must not be declared when the "${CONTAINER_TYPE}" is "${TRUCK}".`,
  GROSS_WEIGHT_FORMAT: `The "${GROSS_WEIGHT}" format must be one of the supported formats: ${supportedFormats}.`,
  NET_WEIGHT_CALCULATION: ({
    calculatedNetWeight,
    containerQuantity,
    eventValue,
    grossWeight,
    tare,
  }: {
    calculatedNetWeight: number;
    containerQuantity: number;
    eventValue: number;
    grossWeight: number;
    tare: number;
  }) =>
    `The calculated net weight (${calculatedNetWeight}) differs from the declared "Event Value" (${eventValue}) by more than ${NET_WEIGHT_CALCULATION_TOLERANCE} kg:  ${grossWeight} - (${tare} × ${containerQuantity}) ≈ ${calculatedNetWeight} [formula: gross_weight - (tare * container_quantity)]`,
  SCALE_TICKET_EXTRACTION_FAILED:
    'The scale ticket could not be processed for verification.',
  SCALE_TICKET_LAYOUT_NOT_RECOGNIZED:
    'The net weight could not be read automatically from the attached scale ticket. Manually compare the ticket with the "Weighing" event.',
  SCALE_TICKET_MISSING_SOURCE:
    'Scale ticket verification was required but no valid source for the scale ticket file could be determined.',
  SCALE_TICKET_NET_WEIGHT_MISMATCH: ({
    expectedNetWeight,
    ticketNetWeight,
  }: {
    expectedNetWeight: number;
    ticketNetWeight: number;
  }) =>
    `The net weight extracted from the scale ticket (${ticketNetWeight}) does not match the "Event Value" (${expectedNetWeight}).`,
  SCALE_TICKET_UNSUPPORTED_LAYOUT: (layout: unknown) =>
    `The scale ticket layout "${String(
      layout,
    )}" specified in "${BoldAttributeName.REQUIRED_ADDITIONAL_VERIFICATIONS}" is not supported.`,
  SCALE_TYPE: (scaleType: unknown) =>
    `The "${SCALE_TYPE}" "${String(scaleType)}" is not supported by the methodology.`,
  SCALE_TYPE_MISMATCH: (scaleType: unknown, accreditationScaleType: unknown) =>
    `The provided "${SCALE_TYPE}" "${String(scaleType)}" does not match the accreditation scale type "${String(accreditationScaleType)}".`,
  TARE_FORMAT: `The "${TARE}" format must be one of the supported formats.`,
  TWO_STEP_CONTAINER_TYPE: (containerType: unknown) =>
    `The "${CONTAINER_TYPE}" for two-step weighing must be ${BoldContainerType.TRUCK}, but "${String(containerType)}" was provided.`,
  TWO_STEP_WEIGHING_EVENT_PARTICIPANT_IDS:
    'The first weighing participant does not match the second weighing participant.',
  TWO_STEP_WEIGHING_EVENT_SCALE_TYPE: (scaleType: unknown) =>
    `The "${SCALE_TYPE}" for two-step weighing must be "${BoldScaleType.WEIGHBRIDGE_SHORT}", but "${String(scaleType)}" was provided.`,
  TWO_STEP_WEIGHING_EVENT_VALUES: ({
    attributeName,
    firstValue,
    secondValue,
  }: {
    attributeName: unknown;
    firstValue: unknown;
    secondValue: unknown;
  }) =>
    `The first weighing "${String(attributeName)}" value "${String(firstValue)}" does not match the second weighing "${String(attributeName)}" value "${String(secondValue)}"`,
  VEHICLE_LICENSE_PLATE_FORMAT: `The "${VEHICLE_LICENSE_PLATE}" format is invalid.`,
  WEIGHING_CAPTURE_METHOD: (captureMethod: unknown) =>
    `The "${WEIGHING_CAPTURE_METHOD}" "${String(captureMethod)}" is not supported by the methodology.`,
} as const;

export const WRONG_FORMAT_RESULT_COMMENTS = {
  CONTAINER_CAPACITY: `The "${CONTAINER_CAPACITY}" must be greater than 0.`,
  CONTAINER_QUANTITY: `The "${CONTAINER_QUANTITY}" must be greater than 0 unless the "${CONTAINER_TYPE}" is "${TRUCK}".`,
  CONTAINER_TYPE: `The "${CONTAINER_TYPE}" must be provided.`,
  DESCRIPTION: `The "${WEIGHING}" event must have a "${DESCRIPTION}", but none was provided.`,
  EVENT_VALUE: (eventValue: unknown) =>
    `The "Event Value" must be provided and greater than 0. Received "${String(eventValue)}".`,
  GROSS_WEIGHT: (grossWeight: unknown) =>
    `The "${GROSS_WEIGHT}" must be provided and greater than 0. Received "${String(grossWeight)}".`,
  TARE: (tare: unknown) =>
    `The "${TARE}" must be provided and greater than 0. Received "${String(tare)}"`,
} as const;

export const NOT_FOUND_RESULT_COMMENTS = {
  ACCREDITATION_EVENT: `The related "${SCALE_ACCREDITATION}" event was not found.`,
  MORE_THAN_TWO_WEIGHING_EVENTS: `More than two "${WEIGHING}" events were found, which is not supported.`,
  NO_WEIGHING_EVENTS: `No "${WEIGHING}" events were found in the document.`,
} as const;
