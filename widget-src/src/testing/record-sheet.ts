import { fireEvent, within, type RenderResult } from '@testing-library/react';

export function recordButton(view: RenderResult, label: RegExp) {
  return [...view.container.querySelectorAll<HTMLButtonElement>('.mh-record-row')].find(b => label.test(b.textContent ?? ''));
}

export function enableDialogs() {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
}

/** jsdom's own state: no dialog can open, and the erase asks through window.confirm. */
export function disableDialogs() {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
}

export function openRecordSheet(view: RenderResult, label: RegExp) {
  enableDialogs();
  const button = recordButton(view, label);
  if (!button) throw Error('Missing record row');
  fireEvent.click(button);
  return within(view.container.querySelector('dialog')!);
}

export function changeDose(view: RenderResult, label: RegExp, value: string) {
  const sheet = openRecordSheet(view, label);
  fireEvent.change(sheet.getByLabelText('Dose'), { target: { value } });
  fireEvent.click(sheet.getByText('Save'));
}
