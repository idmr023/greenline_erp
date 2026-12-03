import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validarArbol, validarRequisitos } from './guiaValidar.js';

const fuente = { nombre: 'gob.pe', url: 'https://www.gob.pe/x', tipo: 'oficial' };
const req = (extra = {}) => ({ id: 'placa', titulo: '¿Necesita placa?', respuesta: 'Sí.', pasos: [], fuentes: [fuente], ...extra });

test('requisitos válidos no dan errores', () => {
  assert.deepEqual(validarRequisitos([req(), req({ id: 'soat' })]), []);
});

test('requisitos: fuente sin https, id repetido y lista vacía', () => {
  assert.ok(validarRequisitos([req({ fuentes: [{ ...fuente, url: 'http://x' }] })]).some((e) => e.includes('https://')));
  assert.ok(validarRequisitos([req(), req()]).some((e) => e.includes('repetido')));
  assert.ok(validarRequisitos([req({ fuentes: [] })]).some((e) => e.includes('al menos una fuente')));
  assert.equal(validarRequisitos([]).length, 1);
});

const res = (nivel = 'usuario') => ({ tipo: 'resultado', nivel, titulo: 'T', causa: 'C', accion: ['A'] });

test('árbol válido no da errores', () => {
  const nodos = { p1: { tipo: 'pregunta', texto: '¿?', si: 'r1', no: 'r2' }, r1: res(), r2: res('tienda') };
  assert.deepEqual(validarArbol('p1', nodos), []);
});

test('árbol: rama rota, ciclo, nodo suelto, nivel inválido y video externo', () => {
  assert.ok(validarArbol('p1', { p1: { tipo: 'pregunta', texto: '¿?', si: 'r1', no: 'nada' }, r1: res() }).some((e) => e.includes('"nada"')));
  const ciclo = { p1: { tipo: 'pregunta', texto: '¿?', si: 'p2', no: 'r1' }, p2: { tipo: 'pregunta', texto: '¿?', si: 'p1', no: 'r1' }, r1: res() };
  assert.ok(validarArbol('p1', ciclo).some((e) => e.includes('ciclo')));
  assert.ok(validarArbol('r1', { r1: res(), suelto: res() }).some((e) => e.startsWith('suelto')));
  assert.ok(validarArbol('r1', { r1: res('otro') }).some((e) => e.includes('nivel')));
  assert.ok(validarArbol('r1', { r1: { ...res(), video: 'https://www.youtube.com/watch?v=x' } }).some((e) => e.includes('youtube-nocookie')));
  assert.ok(validarArbol('falta', { r1: res() })[0].includes('no existe'));
});
