import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { parseFile, parseIntervalFile, TEMPLATES } from '../import-rows';

const csv = (...lines: string[]) => new File([lines.join('\n')], 'datos.csv');
const template = (tab: keyof typeof TEMPLATES) =>
  csv(TEMPLATES[tab].headers.join(','), TEMPLATES[tab].example.join(','));

describe('las plantillas que ofrece la app se pueden importar', () => {
  it('estaciones', async () => {
    const { valid, errors } = await parseFile(template('stations'), 'stations');
    expect(errors).toEqual([]);
    expect(valid[0]).toMatchObject({
      code: 'EST-001',
      geologist: 'Juan Perez',
      description: 'Afloramiento granítico',
      latitude: -33.4569,
      longitude: -70.6483,
      altitude: 850,
      date: '2026-04-15',
      weatherConditions: 'Despejado',
    });
  });

  it('sondajes, con su dirección', async () => {
    const { valid, errors } = await parseFile(template('drillholes'), 'drillholes');
    expect(errors).toEqual([]);
    expect(valid[0]).toMatchObject({
      holeId: 'DDH-001',
      azimuth: 270,
      inclination: -60,
      plannedDepth: 200,
      status: 'En Progreso',
      notes: 'Inicio de campaña',
    });
  });

  it('intervalos', async () => {
    const { valid, errors } = await parseIntervalFile(template('intervals'), { 'DDH-001': 'doc1' });
    expect(errors).toEqual([]);
    expect(valid[0]).toMatchObject({ drillHoleId: 'doc1', toDepth: 5.5, grainSize: 'Fina', recovery: 92 });
  });
});

describe('la dirección del sondaje no se inventa', () => {
  const HEAD = 'holeId,latitud,longitud,profundidad';

  it('una inclinación 0 es horizontal, no vertical', async () => {
    const { valid } = await parseFile(csv(`${HEAD},inclination`, 'S1,-33.4,-70.6,100,0'), 'drillholes');
    expect(valid[0].inclination).toBe(0);
  });

  it.each(['Inclinacion', 'INCLINACIÓN', 'Dip'])('reconoce la columna %s', async (column) => {
    const { valid } = await parseFile(csv(`${HEAD},${column}`, 'S1,-33.4,-70.6,100,-55'), 'drillholes');
    expect(valid[0].inclination).toBe(-55);
  });

  it.each([
    ['inclination', '60'],
    ['inclination', 'sesenta'],
    ['azimuth', '400'],
    ['azimuth', 'N45E'],
  ])('rechaza %s = %s y dice por qué', async (column, value) => {
    const { valid, errors } = await parseFile(csv(`${HEAD},${column}`, `S1,-33.4,-70.6,100,${value}`), 'drillholes');
    expect(valid).toEqual([]);
    expect(errors[0]).toMatchObject({ row: 2, field: column, value });
  });

  it('sin esas columnas usa los valores que anuncia la página', async () => {
    const { valid } = await parseFile(csv(HEAD, 'S1,-33.4,-70.6,100'), 'drillholes');
    expect(valid[0]).toMatchObject({ azimuth: 0, inclination: -90 });
  });
});

describe('números, fechas y letras', () => {
  it.each([
    ['separado por punto y coma', 'code;latitud;longitud;altitud', 'E1;-33,4569;-70,6483;850,5'],
    ['con comillas', 'code,latitud,longitud,altitud', 'E1,"-33,4569","-70,6483","850,5"'],
  ])('coma decimal, %s', async (_, head, row) => {
    const { valid } = await parseFile(csv(head, row), 'stations');
    expect(valid[0]).toMatchObject({ latitude: -33.4569, longitude: -70.6483, altitude: 850.5 });
  });

  it('un número que se puede leer de dos maneras se rechaza', async () => {
    const { errors } = await parseFile(csv('code;lat;lon;altitud', 'E1;-33.4;-70.6;1,850'), 'stations');
    expect(errors[0]).toMatchObject({ field: 'altitude', value: '1,850' });
  });

  it('la altitud 0 es un dato', async () => {
    const { valid } = await parseFile(csv('code,lat,lon,altitud', 'E1,-33.4,-70.6,0'), 'stations');
    expect(valid[0].altitude).toBe(0);
  });

  it('lee un CSV guardado por Excel en Windows', async () => {
    const bytes = Uint8Array.from('code,lat,lon,geologo\nE1,-33.4,-70.6,Muñoz', (c) => c.charCodeAt(0));
    const { valid } = await parseFile(new File([bytes], 'datos.csv'), 'stations');
    expect(valid[0].geologist).toBe('Muñoz');
  });

  it('lee la fecha y los números de un .xlsx', async () => {
    const sheet = utils.aoa_to_sheet([
      ['Codigo', 'Latitud', 'Longitud', 'Fecha'],
      [],
      ['E1', -33.4, -70.6, { t: 'n', v: 46127, z: 'dd-mm-yyyy' }],
      ['E2', 'mala', -70.6, 46127],
    ]);
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'Hoja1');
    const file = new File([write(book, { type: 'array', bookType: 'xlsx' })], 'datos.xlsx');
    const { valid, errors } = await parseFile(file, 'stations');
    expect(valid[0]).toMatchObject({ code: 'E1', latitude: -33.4, date: '2026-04-15' });
    expect(errors[0]).toMatchObject({ row: 4, field: 'latitude' });
  });
});
