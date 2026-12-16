// Small helpers for building the page, shared by main.ts and the editor.

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null) node.append(child);
  return node;
}

let toastTimer: number | undefined;

export function showToast(text: string): void {
  let toast = document.getElementById('toast');
  if (!toast) document.body.append((toast = el('div', { id: 'toast' })));
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 4000);
}

/** Asks a yes/no question in a dialog; resolves true if the reader confirms. */
export function confirmAction(title: string, text: string, okLabel: string): Promise<boolean> {
  const confirmDialog = document.getElementById('confirm-dialog') as HTMLDialogElement;
  document.getElementById('confirm-title')!.textContent = title;
  document.getElementById('confirm-text')!.textContent = text;
  document.getElementById('confirm-ok')!.textContent = okLabel;
  confirmDialog.returnValue = '';
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'ok'), { once: true });
  });
}
