import { MAX_DOCUMENT_OBJECTS } from './limits.js';

const assets = new URL('../vendor/pdfjs/', import.meta.url);

export async function* renderPdfPages(file, availableObjects) {
    const { getDocument, GlobalWorkerOptions } = await import(new URL('pdf.min.mjs', assets));
    GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', assets).href;
    const task = getDocument({
        data: await file.arrayBuffer(),
        cMapUrl: new URL('cmaps/', assets).href,
        iccUrl: new URL('iccs/', assets).href,
        standardFontDataUrl: new URL('standard_fonts/', assets).href,
        wasmUrl: new URL('wasm/', assets).href,
        stopAtErrors: true,
    });
    const canvas = document.createElement('canvas');
    try {
        const pdf = await task.promise.catch(error => {
            if (error.name === 'PasswordException') throw new Error('PDF защищён паролем.');
            throw new Error('Не удалось открыть PDF.', { cause: error });
        });
        if (pdf.numPages > availableObjects) {
            throw new Error(`На доске может быть не более ${MAX_DOCUMENT_OBJECTS} объектов.`);
        }
        for (let number = 1; number <= pdf.numPages; number++) {
            const page = await pdf.getPage(number);
            const { width, height } = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(1200 / width, 1000 / height) });
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({ canvas, viewport, background: '#ffffff' }).promise;
            page.cleanup();
            yield canvas.toDataURL('image/webp', 0.9);
        }
    } finally {
        canvas.width = canvas.height = 0;
        await task.destroy();
    }
}
