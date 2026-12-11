import type {
  DocumentAddress,
  DocumentAddressWithCoordinates,
} from '@carrot-fndn/shared/types';

import { isNil } from './common.helpers';

export const hasAddressCoordinates = (
  address: DocumentAddress,
): address is DocumentAddressWithCoordinates =>
  !isNil(address.latitude) && !isNil(address.longitude);

// A participant registered without a street number carries "0"; documents print "S/N".
export const omitZeroStreetNumber = (number: string): string | undefined =>
  /^0+$/.test(number.trim()) ? undefined : number;
