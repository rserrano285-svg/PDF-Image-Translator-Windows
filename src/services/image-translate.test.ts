import { splitTranslationByWords } from './image-translate';

jest.mock('tesseract.js', () => ({ createWorker: jest.fn() }));

describe('splitTranslationByWords', () => {
  it('reparte la traducción completa entre segmentos cuando coinciden las palabras', () => {
    expect(splitTranslationByWords('Que tengas un día maravilloso patriotas', [3, 3]))
      .toEqual(['Que tengas un', 'día maravilloso patriotas']);
  });

  it('devuelve null si el traductor cambió el número de palabras', () => {
    expect(splitTranslationByWords('Un día', [3, 4])).toBeNull();
  });

  it('no reparte texto vacío', () => {
    expect(splitTranslationByWords('algo', [0, 0])).toBeNull();
  });
});
