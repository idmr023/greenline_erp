import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatoPrecio, nombreArchivo, partirLineas } from './piezas.js';

// 10 px por carácter.
const medir = (t) => t.length * 10;

test('parte el texto en líneas que caben en el ancho', () => {
  assert.deepEqual(partirLineas('Moto eléctrica para la ciudad', medir, 150), ['Moto eléctrica', 'para la ciudad']);
  assert.deepEqual(partirLineas('', medir, 150), []);
});

test('una palabra más larga que el ancho queda sola y no se pierde', () => {
  assert.deepEqual(partirLineas('Supercalifragilístico ok', medir, 100), ['Supercalifragilístico', 'ok']);
});

test('recorta con puntos suspensivos al pasar el máximo de líneas', () => {
  const lineas = partirLineas('uno dos tres cuatro cinco seis siete', medir, 90, 2);
  assert.equal(lineas.length, 2);
  assert.ok(lineas[1].endsWith('...'));
  assert.ok(medir(lineas[1]) <= 90);
});

test('precio y nombre de archivo', () => {
  assert.equal(formatoPrecio(4599), 'S/ 4,599');
  assert.equal(formatoPrecio(2599.5), 'S/ 2,599.5');
  assert.equal(formatoPrecio(0), '');
  assert.equal(nombreArchivo('GreenLine H5 Pro (2026)', 'post'), 'greenline-greenline-h5-pro-2026-post.png');
});
