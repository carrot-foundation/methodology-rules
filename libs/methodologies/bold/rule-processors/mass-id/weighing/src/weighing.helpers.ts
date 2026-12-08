import type { RenderedRuleFinding } from '@carrot-fndn/shared/rule/result';

import {
  decimalMassDifference,
  findCanonicalValue,
  getOrDefault,
  isNil,
  isNonEmptyString,
  isNonZeroPositive,
  isNonZeroPositiveInt,
  isValidLicensePlate,
} from '@carrot-fndn/shared/helpers';
import {
  getEventAttributeByName,
  getEventAttributeValue,
} from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  getApplicableAccreditationResultEvent,
  getApprovedExceptions,
  isApprovedExceptionValid,
} from '@carrot-fndn/shared/methodologies/bold/helpers';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  BoldAttributeName,
  BoldContainerType,
  type BoldDocument,
  type BoldDocumentEvent,
  type BoldDocumentEventAttribute,
  BoldDocumentEventName,
  BoldScaleType,
  BoldWeighingCaptureMethod,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type AdditionalVerificationAttributeValue,
  type BoldAttributeValue,
  DocumentEventAttributeFormat,
} from '@carrot-fndn/shared/types';
import BigNumber from 'bignumber.js';

import { NET_WEIGHT_CALCULATION_TOLERANCE } from './weighing.constants';
import { WEIGHING_FINDINGS } from './weighing.findings';
import {
  type ContainerCapacityApprovedException,
  type ContainerQuantityApprovedException,
  type ScaleTicketApprovedException,
  type TareApprovedException,
} from './weighing.types';
import {
  isAdditionalVerificationAttributeValue,
  isContainerCapacityApprovedException,
  isContainerQuantityApprovedException,
  isScaleTicketApprovedException,
  isTareApprovedException,
} from './weighing.validators';

const { ACCREDITATION_RESULT, MONITORING_SYSTEMS_AND_EQUIPMENT, WEIGHING } =
  BoldDocumentEventName;
const {
  CONTAINER_CAPACITY,
  CONTAINER_QUANTITY,
  CONTAINER_TYPE,
  DESCRIPTION,
  GROSS_WEIGHT,
  REQUIRED_ADDITIONAL_VERIFICATIONS,
  SCALE_TYPE,
  TARE,
  VEHICLE_LICENSE_PLATE,
  WEIGHING_CAPTURE_METHOD,
} = BoldAttributeName;

export type ValidationResult = { errors: RenderedRuleFinding[] };

export interface WeighingValues {
  accreditationScaleType: BoldAttributeValue | undefined;
  containerCapacityAttribute: BoldDocumentEventAttribute | undefined;
  containerCapacityException: ContainerCapacityApprovedException | undefined;
  containerQuantity: BoldAttributeValue | undefined;
  containerQuantityException: ContainerQuantityApprovedException | undefined;
  containerType: string | undefined;
  description: BoldAttributeValue | undefined;
  eventValue: number | undefined;
  grossWeight: BoldDocumentEventAttribute | undefined;
  scaleType: BoldAttributeValue | undefined;
  tare: BoldDocumentEventAttribute | undefined;
  tareException: TareApprovedException | undefined;
  vehicleLicensePlateAttribute: BoldDocumentEventAttribute | undefined;
  weighingCaptureMethod: string | undefined;
}

const hasValidAttributeFormat = (
  attribute?: BoldDocumentEventAttribute,
): boolean =>
  (Object.values(DocumentEventAttributeFormat) as unknown[]).includes(
    attribute?.format,
  );

const hasPositiveFloatAttributeValue = (
  attribute?: BoldDocumentEventAttribute,
): boolean => isNonZeroPositive(attribute?.value);

const isTruckContainer = (values: WeighingValues): boolean =>
  values.containerType === BoldContainerType.TRUCK.toString();

const isAttributeOmitted = (attribute?: BoldDocumentEventAttribute): boolean =>
  isNil(attribute?.value) || attribute.value === '';

const shouldSkipValidationWithTareException = (
  values: WeighingValues,
  isOmitted: boolean,
): boolean => isExceptionValid(values.tareException) && isOmitted;

const shouldSkipNetWeightCalculationWithTareException = (
  values: WeighingValues,
): boolean =>
  isExceptionValid(values.tareException) &&
  (isAttributeOmitted(values.grossWeight) || isAttributeOmitted(values.tare));

export const getRequiredAdditionalVerificationsFromAccreditationDocument = (
  recyclerAccreditationDocument: BoldDocument,
): AdditionalVerificationAttributeValue | undefined => {
  const accreditationResultEvent = getApplicableAccreditationResultEvent(
    recyclerAccreditationDocument,
    new Date(),
  );

  if (!accreditationResultEvent) {
    return;
  }

  const additionalVerifications = getEventAttributeValue(
    accreditationResultEvent,
    REQUIRED_ADDITIONAL_VERIFICATIONS,
  );

  if (!isAdditionalVerificationAttributeValue(additionalVerifications)) {
    return;
  }

  return additionalVerifications;
};

export const getTareExceptionFromAccreditationDocument = (
  recyclerAccreditationDocument: BoldDocument,
): TareApprovedException | undefined => {
  const exceptions = getApprovedExceptions(
    recyclerAccreditationDocument,
    ACCREDITATION_RESULT,
  );

  if (!exceptions) {
    return undefined;
  }

  const tareException = exceptions.find(
    (exception) =>
      exception['Attribute Location'].Event === WEIGHING.toString() &&
      exception['Attribute Name'] === TARE.toString(),
  );

  return isTareApprovedException(tareException) ? tareException : undefined;
};

export const getContainerCapacityExceptionFromAccreditationDocument = (
  recyclerAccreditationDocument: BoldDocument,
): ContainerCapacityApprovedException | undefined => {
  const exceptions = getApprovedExceptions(
    recyclerAccreditationDocument,
    ACCREDITATION_RESULT,
  );

  if (!exceptions) {
    return undefined;
  }

  const containerCapacityException = exceptions.find(
    (exception) =>
      exception['Attribute Location'].Event === WEIGHING.toString() &&
      exception['Attribute Name'] === CONTAINER_CAPACITY.toString(),
  );

  return isContainerCapacityApprovedException(containerCapacityException)
    ? containerCapacityException
    : undefined;
};

export const getContainerQuantityExceptionFromAccreditationDocument = (
  recyclerAccreditationDocument: BoldDocument,
): ContainerQuantityApprovedException | undefined => {
  const exceptions = getApprovedExceptions(
    recyclerAccreditationDocument,
    ACCREDITATION_RESULT,
  );

  if (!exceptions) {
    return undefined;
  }

  const containerQuantityException = exceptions.find(
    (exception) =>
      exception['Attribute Location'].Event === WEIGHING.toString() &&
      exception['Attribute Name'] === CONTAINER_QUANTITY.toString(),
  );

  return isContainerQuantityApprovedException(containerQuantityException)
    ? containerQuantityException
    : undefined;
};

export const getScaleTicketExceptionFromAccreditationDocument = (
  recyclerAccreditationDocument: BoldDocument,
  wasteGeneratorParticipantId: string | undefined,
): ScaleTicketApprovedException | undefined =>
  getApprovedExceptions(recyclerAccreditationDocument, ACCREDITATION_RESULT)
    ?.filter(isScaleTicketApprovedException)
    .find(
      (exception) =>
        exception['Waste Generator Participant ID'] ===
          wasteGeneratorParticipantId && isApprovedExceptionValid(exception),
    );

export const isExceptionValid = (
  exception:
    | ContainerCapacityApprovedException
    | ContainerQuantityApprovedException
    | TareApprovedException
    | undefined,
): boolean => {
  const isValidException =
    isTareApprovedException(exception) ||
    isContainerCapacityApprovedException(exception) ||
    isContainerQuantityApprovedException(exception);

  if (!isValidException) {
    return false;
  }

  return isApprovedExceptionValid(exception);
};

export const getAccreditationScaleType = (
  recyclerAccreditationDocument: BoldDocument,
): BoldAttributeValue | undefined => {
  const monitoringSystemsAndEquipmentEvent =
    recyclerAccreditationDocument.externalEvents?.find(
      eventNameIsAnyOf([MONITORING_SYSTEMS_AND_EQUIPMENT]),
    );

  return getEventAttributeValue(monitoringSystemsAndEquipmentEvent, SCALE_TYPE);
};

export const getValuesRelatedToWeighing = (
  weighingEvent: BoldDocumentEvent,
  recyclerAccreditationDocument: BoldDocument,
): WeighingValues => ({
  accreditationScaleType: getAccreditationScaleType(
    recyclerAccreditationDocument,
  ),
  containerCapacityAttribute: getEventAttributeByName(
    weighingEvent,
    CONTAINER_CAPACITY,
  ),
  containerCapacityException:
    getContainerCapacityExceptionFromAccreditationDocument(
      recyclerAccreditationDocument,
    ),
  containerQuantity: getEventAttributeValue(weighingEvent, CONTAINER_QUANTITY),
  containerQuantityException:
    getContainerQuantityExceptionFromAccreditationDocument(
      recyclerAccreditationDocument,
    ),
  containerType: getEventAttributeValue(
    weighingEvent,
    CONTAINER_TYPE,
  )?.toString(),
  description: getEventAttributeValue(weighingEvent, DESCRIPTION),
  eventValue: weighingEvent.value,
  grossWeight: getEventAttributeByName(weighingEvent, GROSS_WEIGHT),
  scaleType: getEventAttributeValue(weighingEvent, SCALE_TYPE),
  tare: getEventAttributeByName(weighingEvent, TARE),
  tareException: getTareExceptionFromAccreditationDocument(
    recyclerAccreditationDocument,
  ),
  vehicleLicensePlateAttribute: getEventAttributeByName(
    weighingEvent,
    VEHICLE_LICENSE_PLATE,
  ),
  weighingCaptureMethod: getEventAttributeValue(
    weighingEvent,
    WEIGHING_CAPTURE_METHOD,
  )?.toString(),
});

export const getWeighingEvents = (
  document: BoldDocument,
): BoldDocumentEvent[] =>
  getOrDefault(
    document.externalEvents?.filter(
      (event) => String(event.name) === String(WEIGHING),
    ),
    [],
  );

type Validator = (
  values: WeighingValues,
  isTwoStep?: boolean,
) => ValidationResult;

const validators: Record<string, Validator> = {
  containerCapacity: (values) => {
    if (isExceptionValid(values.containerCapacityException)) {
      return { errors: [] };
    }

    const errors: RenderedRuleFinding[] = [];

    if (!hasPositiveFloatAttributeValue(values.containerCapacityAttribute)) {
      errors.push(WEIGHING_FINDINGS.render('WRONG_FORMAT.CONTAINER_CAPACITY'));
    }

    if (!hasValidAttributeFormat(values.containerCapacityAttribute)) {
      errors.push(
        WEIGHING_FINDINGS.render('INVALID.CONTAINER_CAPACITY_FORMAT'),
      );
    }

    return { errors };
  },

  containerQuantity: (values) => {
    const errors: RenderedRuleFinding[] = [];
    const isTruck = isTruckContainer(values);

    if (isTruck && isNonZeroPositiveInt(values.containerQuantity)) {
      errors.push(WEIGHING_FINDINGS.render('INVALID.CONTAINER_QUANTITY'));
    }

    if (
      !isTruck &&
      !isNonZeroPositiveInt(values.containerQuantity) &&
      !isExceptionValid(values.containerQuantityException)
    ) {
      errors.push(WEIGHING_FINDINGS.render('WRONG_FORMAT.CONTAINER_QUANTITY'));
    }

    return { errors };
  },

  containerType: (values, isTwoStep) => {
    if (!values.containerType) {
      return {
        errors: [WEIGHING_FINDINGS.render('WRONG_FORMAT.CONTAINER_TYPE')],
      };
    }

    if (
      isTwoStep === true &&
      values.containerType !== BoldContainerType.TRUCK.toString()
    ) {
      return {
        errors: [
          WEIGHING_FINDINGS.render(
            'INVALID.TWO_STEP_CONTAINER_TYPE',
            values.containerType,
          ),
        ],
      };
    }

    return { errors: [] };
  },

  description: (values) =>
    isNonEmptyString(values.description)
      ? { errors: [] }
      : { errors: [WEIGHING_FINDINGS.render('WRONG_FORMAT.DESCRIPTION')] },

  eventValue: (values) => {
    const errors: RenderedRuleFinding[] = [];

    if (!isNonZeroPositive(values.eventValue)) {
      errors.push(
        WEIGHING_FINDINGS.render('WRONG_FORMAT.EVENT_VALUE', values.eventValue),
      );
    }

    return { errors };
  },

  grossWeight: (values) => {
    const errors: RenderedRuleFinding[] = [];

    if (
      shouldSkipValidationWithTareException(
        values,
        isAttributeOmitted(values.grossWeight),
      )
    ) {
      return { errors: [] };
    }

    if (!hasPositiveFloatAttributeValue(values.grossWeight)) {
      errors.push(
        WEIGHING_FINDINGS.render(
          'WRONG_FORMAT.GROSS_WEIGHT',
          values.grossWeight?.value,
        ),
      );
    }

    if (!hasValidAttributeFormat(values.grossWeight)) {
      errors.push(WEIGHING_FINDINGS.render('INVALID.GROSS_WEIGHT_FORMAT'));
    }

    return { errors };
  },

  netWeightCalculation: (values) => {
    if (shouldSkipNetWeightCalculationWithTareException(values)) {
      return { errors: [] };
    }

    if (
      isNil(values.grossWeight?.value) ||
      isNil(values.tare?.value) ||
      isNil(values.containerQuantity) ||
      isNil(values.eventValue) ||
      values.eventValue === 0
    ) {
      return { errors: [] };
    }

    const massNetWeight = Number(values.eventValue);
    const grossWeight = Number(values.grossWeight.value);
    const tare = Number(values.tare.value);
    const containerQuantity = Number(values.containerQuantity);

    const calculatedNetWeight = decimalMassDifference(
      grossWeight,
      new BigNumber(tare).times(containerQuantity),
    );
    const diff = decimalMassDifference(
      calculatedNetWeight,
      massNetWeight,
    ).abs();

    if (diff.gt(NET_WEIGHT_CALCULATION_TOLERANCE)) {
      return {
        errors: [
          WEIGHING_FINDINGS.render('INVALID.NET_WEIGHT_CALCULATION', {
            calculatedNetWeight: calculatedNetWeight.toNumber(),
            containerQuantity,
            eventValue: values.eventValue,
            grossWeight,
            tare,
          }),
        ],
      };
    }

    return { errors: [] };
  },

  scaleType: (values, isTwoStep) => {
    const errors: RenderedRuleFinding[] = [];

    if (!isNonEmptyString(values.accreditationScaleType)) {
      return {
        errors: [WEIGHING_FINDINGS.render('NOT_FOUND.ACCREDITATION_EVENT')],
      };
    }

    const scaleTypes = Object.values(BoldScaleType);
    const scaleType = findCanonicalValue(values.scaleType, scaleTypes);
    const accreditationScaleType = findCanonicalValue(
      values.accreditationScaleType,
      scaleTypes,
    );

    const normalizeScaleType = (value: unknown): string =>
      String(value) === BoldScaleType.WEIGHBRIDGE
        ? BoldScaleType.WEIGHBRIDGE_SHORT
        : String(value);

    if (
      normalizeScaleType(scaleType ?? values.scaleType) !==
      normalizeScaleType(
        accreditationScaleType ?? values.accreditationScaleType,
      )
    ) {
      errors.push(
        WEIGHING_FINDINGS.render(
          'INVALID.SCALE_TYPE_MISMATCH',
          values.scaleType,
          values.accreditationScaleType,
        ),
      );
    }

    if (!scaleType) {
      errors.push(
        WEIGHING_FINDINGS.render('INVALID.SCALE_TYPE', values.scaleType),
      );
    }

    if (
      isTwoStep === true &&
      scaleType !== BoldScaleType.WEIGHBRIDGE &&
      scaleType !== BoldScaleType.WEIGHBRIDGE_SHORT
    ) {
      errors.push(
        WEIGHING_FINDINGS.render(
          'INVALID.TWO_STEP_WEIGHING_EVENT_SCALE_TYPE',
          values.scaleType,
        ),
      );
    }

    return { errors };
  },

  tare: (values) => {
    const errors: RenderedRuleFinding[] = [];

    if (
      shouldSkipValidationWithTareException(
        values,
        isAttributeOmitted(values.tare),
      )
    ) {
      return { errors: [] };
    }

    if (!hasPositiveFloatAttributeValue(values.tare)) {
      errors.push(
        WEIGHING_FINDINGS.render('WRONG_FORMAT.TARE', values.tare?.value),
      );
    }

    if (!hasValidAttributeFormat(values.tare)) {
      errors.push(WEIGHING_FINDINGS.render('INVALID.TARE_FORMAT'));
    }

    return { errors };
  },

  vehicleLicensePlate: (values) => {
    const errors: RenderedRuleFinding[] = [];
    const attribute = values.vehicleLicensePlateAttribute;

    if (!isValidLicensePlate(attribute?.value)) {
      errors.push(
        WEIGHING_FINDINGS.render('INVALID.VEHICLE_LICENSE_PLATE_FORMAT'),
      );
    }

    return { errors };
  },

  weighingCaptureMethod: (values) => {
    if (
      (Object.values(BoldWeighingCaptureMethod) as unknown[]).includes(
        values.weighingCaptureMethod,
      )
    ) {
      return { errors: [] };
    }

    return {
      errors: [
        WEIGHING_FINDINGS.render(
          'INVALID.WEIGHING_CAPTURE_METHOD',
          values.weighingCaptureMethod,
        ),
      ],
    };
  },
};

export const validateWeighingValues = (
  values: WeighingValues,
  isTwoStepWeighingEvent: boolean | undefined,
): ValidationResult => {
  const results: ValidationResult = { errors: [] };

  for (const validator of Object.values(validators)) {
    results.errors.push(...validator(values, isTwoStepWeighingEvent).errors);
  }

  return results;
};

export const validateTwoStepWeighingEvents = (
  events: BoldDocumentEvent[],
): ValidationResult => {
  const errors: RenderedRuleFinding[] = [];
  const firstEvent = events[0];
  const secondEvent = events[1];

  if (firstEvent?.participant.id !== secondEvent?.participant.id) {
    errors.push(
      WEIGHING_FINDINGS.render(
        'INVALID.TWO_STEP_WEIGHING_EVENT_PARTICIPANT_IDS',
      ),
    );
  }

  const attributesToCheck = [
    WEIGHING_CAPTURE_METHOD,
    SCALE_TYPE,
    CONTAINER_CAPACITY,
    CONTAINER_TYPE,
    GROSS_WEIGHT,
    VEHICLE_LICENSE_PLATE,
  ];

  for (const attributeName of attributesToCheck) {
    const firstValue = getEventAttributeValue(firstEvent, attributeName);
    const secondValue = getEventAttributeValue(secondEvent, attributeName);

    if (firstValue !== secondValue) {
      errors.push(
        WEIGHING_FINDINGS.render('INVALID.TWO_STEP_WEIGHING_EVENT_VALUES', {
          attributeName,
          firstValue,
          secondValue,
        }),
      );
    }
  }

  return { errors };
};
