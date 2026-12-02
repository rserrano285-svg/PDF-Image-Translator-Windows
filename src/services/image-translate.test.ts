import { isHandleOrBrand } from './image-translate';

jest.mock('tesseract.js', () => ({ createWorker: jest.fn() }));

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
