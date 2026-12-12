import { noteClearedFor } from '../lib/cleared-erase';
import { noteDevicePage, saveToLocalStorage, type LoadedData } from '../lib/storage';

/** A saved guest snapshot for the storefront (US-15 AC10). */
export function saveGuestMirror(
  inputs: LoadedData['inputs'], previousMeasurements: LoadedData['previousMeasurements'],
  medications: LoadedData['medications'], screenings: LoadedData['screenings'],
  labEgfr: LoadedData['labEgfr'] = null, psa: LoadedData['psa'] = null,
): void {
  noteDevicePage();
  noteClearedFor('local', '[0,null]');
  saveToLocalStorage('[0,null]', { inputs, previousMeasurements, medications, screenings, labEgfr, psa });
}
