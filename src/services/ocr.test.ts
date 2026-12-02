import { createWorker } from 'tesseract.js';
import { ocrImage, ocrLanguages } from './ocr';

jest.mock('tesseract.js', () => ({
  createWorker: jest.fn(),
}));

const mockedCreateWorker = createWorker as jest.MockedFunction<typeof createWorker>;

function fakeWorker() {
  return {
    setParameters: jest.fn().mockResolvedValue(undefined),
    recognize: jest.fn().mockResolvedValue({
      data: { text: 'Hola mundo', blocks: [] },
    }),
    terminate: jest.fn().mockResolvedValue(undefined),
  };
}

describe('ocrLanguages', () => {
  it('usa el idioma de origen indicado en vez de inglés fijo', () => {
    expect(ocrLanguages('es')).toEqual(['spa']);
    expect(ocrLanguages('fr')).toEqual(['fra']);
  });

  it('detecta varios idiomas cuando el origen es automático', () => {
    const langs = ocrLanguages('auto');
    expect(langs.length).toBeGreaterThan(1);
    expect(langs).toContain('eng');
    expect(langs).toContain('spa');
  });
});

describe('ocrImage', () => {
  beforeEach(() => {
    mockedCreateWorker.mockReset();
    mockedCreateWorker.mockImplementation(async () => fakeWorker() as never);
  });

  it('crea el worker con el idioma de origen solicitado', async () => {
    await ocrImage(new Blob(['x'], { type: 'image/png' }), { source: 'es' });
    expect(mockedCreateWorker).toHaveBeenCalledWith(['spa']);
  });

  it('crea el worker con varios idiomas en modo automático', async () => {
    await ocrImage(new Blob(['x'], { type: 'image/png' }), { source: 'auto' });
    const langs = mockedCreateWorker.mock.calls[0][0] as string[];
    expect(langs.length).toBeGreaterThan(1);
  });
});
