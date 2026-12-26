/** Prints one element on its own page size: no blank second page, no app chrome, no browser margins on thermal rolls. */
export function printElement(el: HTMLElement, format: '58mm' | '80mm' | 'A4'): void {
  document.getElementById('print-root')?.remove();
  document.getElementById('print-page-style')?.remove();
  const root = document.createElement('div');
  root.id = 'print-root';
  root.className = `print-${format}`;
  root.appendChild(el.cloneNode(true));
  document.body.appendChild(root);

  // Measure the receipt at its real paper width so the roll is cut right after the last line
  let size = 'A4';
  if (format !== 'A4') {
    root.style.cssText = `display:block;position:absolute;left:-9999px;top:0;width:${format}`;
    const mm = Math.ceil((root.getBoundingClientRect().height * 25.4) / 96) + 4;
    root.style.cssText = '';
    size = `${format} ${Math.max(mm, 60)}mm`;
  }
  const style = document.createElement('style');
  style.id = 'print-page-style';
  style.textContent = `@page { size: ${size}; margin: ${format === 'A4' ? '12mm' : '0'}; }`;
  document.head.appendChild(style);

  const done = () => {
    root.remove();
    style.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}
