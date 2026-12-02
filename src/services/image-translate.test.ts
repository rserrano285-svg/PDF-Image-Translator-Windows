import { isHandleOrBrand, dedupeOcrWords, ocrCanvasFor } from './image-translate';

jest.mock('tesseract.js', () => ({ createWorker: jest.fn() }));

describe('deduplicación de detecciones', () => {
  it('elimina palabras repetidas de distintas pasadas de OCR', () => {
    const words = [
      { str: 'Your', x: 10, y0: 10, y1: 30, w: 40, h: 20, confidence: 90 },
      { str: 'Your', x: 11, y0: 11, y1: 30, w: 40, h: 20, confidence: 80 },
      { str: 'consciousness', x: 60, y0: 10, y1: 30, w: 150, h: 20, confidence: 92 },
    ];
    const result = dedupeOcrWords(words);
    expect(result).toHaveLength(2);
    expect(result.map((w) => w.str)).toEqual(['Your', 'consciousness']);
  });
});

describe('fuente del OCR secundario', () => {
  it('usa siempre la imagen original inmutable, nunca el canvas ya dibujado', () => {
    const working = { id: 'working' } as never;
    const source = { id: 'source' } as never;
    expect(ocrCanvasFor('secondary', working, source)).toBe(source);
    expect(ocrCanvasFor('primary', working, source)).toBe(working);
  });
});

describe('isHandleOrBrand', () => {
  it('detecta la marca SourceMessages y no la envía al traductor', () => {
    expect(isHandleOrBrand('SourceMessages')).toBe(true);
  });

  it('detecta usuarios y sitios web', () => {
    expect(isHandleOrBrand('@usuario')).toBe(true);
    expect(isHandleOrBrand('sitio.com')).toBe(true);
  });

  it('no marca frases normales como marcas', () => {
    expect(isHandleOrBrand('Your consciousness is expanding')).toBe(false);
  });
});
