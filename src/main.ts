import './style.css';
import gin from './gin.js';

const fileInput = document.querySelector<HTMLInputElement>('#file');
const widthInput = document.querySelector<HTMLInputElement>('#width');
const heightInput = document.querySelector<HTMLInputElement>('#height');
const formatInput = document.querySelector<HTMLSelectElement>('#format');
const processButton = document.querySelector<HTMLButtonElement>('#process');
const statusText = document.querySelector<HTMLParagraphElement>('#status');
const output = document.querySelector<HTMLElement>('#output');
const preview = document.querySelector<HTMLImageElement>('#preview');
const download = document.querySelector<HTMLAnchorElement>('#download');

if (!fileInput || !widthInput || !heightInput || !formatInput || !processButton || !statusText || !output || !preview || !download) {
  throw new Error('The demo could not find its HTML elements.');
}

let selectedFile: File | null = null;
let objectUrl: string | null = null;

fileInput.addEventListener('change', () => {
  selectedFile = fileInput.files?.[0] ?? null;
  processButton.disabled = selectedFile === null;
  output.hidden = true;
  statusText.textContent = selectedFile === null ? 'Choose an image to start.' : `Ready: ${selectedFile.name}`;
});

processButton.addEventListener('click', () => {
  if (selectedFile === null) {
    return;
  }

  processButton.disabled = true;
  output.hidden = true;
  statusText.textContent = 'Processing in the worker…';

  const pipeline = gin(selectedFile, { timeoutMs: 15_000 })
    .rotate()
    .resize({
      width: Number(widthInput.value),
      height: Number(heightInput.value),
      fit: 'inside',
      withoutEnlargement: true
    });

  if (formatInput.value === 'png') {
    pipeline.png();
  } else if (formatInput.value === 'webp') {
    pipeline.webp({ quality: 82 });
  } else {
    pipeline.jpeg({ quality: 82 });
  }

  void pipeline
    .toBlob()
    .then((result) => {
      if (objectUrl !== null) {
        URL.revokeObjectURL(objectUrl);
      }
      objectUrl = URL.createObjectURL(result.data);
      preview.src = objectUrl;
      download.href = objectUrl;
      download.download = `gin-result.${result.format === 'jpeg' ? 'jpg' : result.format}`;
      output.hidden = false;
      statusText.textContent = `Result: ${result.format}, ${result.width} × ${result.height}, ${result.data.size} bytes.`;
    })
    .catch((error: unknown) => {
      statusText.textContent = error instanceof Error ? error.message : String(error);
    })
    .finally(() => {
      processButton.disabled = false;
    });
});
