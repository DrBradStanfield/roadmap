import { ERASE_CONFIRM, ERASE_STAYS, ERASE_SUMMARY, ERASE_TITLE } from './erase-copy';

export function confirmErase(): boolean | Promise<boolean> {
  const dialog = document.createElement('dialog');
  if (!dialog.showModal) return window.confirm(ERASE_CONFIRM);
  if (document.getElementById('hr-erase-title')) return false;

  const title = document.createElement('h2');
  title.id = 'hr-erase-title';
  title.textContent = ERASE_TITLE;
  const intro = document.createElement('p');
  intro.id = 'hr-erase-summary';
  intro.textContent = ERASE_SUMMARY;
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.setAttribute('aria-describedby', intro.id);
  dialog.style.cssText = 'max-width:min(30rem,85vw);max-height:80vh;overflow:auto;border:0;border-radius:12px;padding:20px;font:16px/1.5 system-ui';

  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'See what stays';
  summary.style.cssText = 'cursor:pointer;padding:10px 0;text-decoration:underline';
  const stays = document.createElement('div');
  stays.style.whiteSpace = 'pre-line';
  stays.textContent = ERASE_STAYS;
  details.append(summary, stays);

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.style.cssText = 'cursor:pointer;padding:10px 16px;margin:12px 12px 0 0;font:inherit';
  const erase = cancel.cloneNode() as HTMLButtonElement;
  erase.textContent = 'Delete';
  erase.style.cssText += ';background:#a32121;color:white;border:0';
  dialog.append(title, intro, details, cancel, erase);
  document.body.append(dialog);
  return new Promise(resolve => {
    function finish(confirmed: boolean) {
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(confirmed);
    }
    cancel.onclick = dialog.oncancel = dialog.onclose = () => finish(false);
    erase.onclick = () => finish(true);
    dialog.showModal();
  });
}
