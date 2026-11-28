import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { abrirConcesion, concederAcceso, crearSolicitud } from './acceso.js';
import { ErrorDescifrado } from './aead.js';
import { bytesAleatorios } from './random.js';

const VAULT = 'vault-1';
const USER = 'user-1';

async function escenario() {
  const kek = bytesAleatorios(32);
  const dek = bytesAleatorios(32);
  const solicitud = await crearSolicitud(kek, { vaultId: VAULT });
  const r = await concederAcceso(dek, { vaultId: VAULT, keyVersion: 1, userId: USER, publica: solicitud.publica });
  return { kek, dek, solicitud, concesion: { ...r, keyVersion: 1 } };
}

describe('Acceso por usuario sin maestra', () => {
  test('el miembro recupera la DEK con su KEK', async () => {
    const { kek, dek, solicitud, concesion } = await escenario();
    const abierta = await abrirConcesion(kek, { vaultId: VAULT, userId: USER, solicitud, concesion });
    assert.deepEqual(Buffer.from(abierta), Buffer.from(dek));
  });

  test('otra contraseña (otra KEK) no abre', async () => {
    const { solicitud, concesion } = await escenario();
    await assert.rejects(
      abrirConcesion(bytesAleatorios(32), { vaultId: VAULT, userId: USER, solicitud, concesion }),
      ErrorDescifrado,
    );
  });

  test('una concesión no sirve para otro usuario', async () => {
    const { kek, solicitud, concesion } = await escenario();
    await assert.rejects(
      abrirConcesion(kek, { vaultId: VAULT, userId: 'user-2', solicitud, concesion }),
      ErrorDescifrado,
    );
  });

  test('una concesión no sirve para otra solicitud del mismo usuario', async () => {
    const { kek, concesion } = await escenario();
    const otra = await crearSolicitud(kek, { vaultId: VAULT });
    await assert.rejects(abrirConcesion(kek, { vaultId: VAULT, userId: USER, solicitud: otra, concesion }));
  });

  test('cambiar el keyVersion declarado hace fallar el descifrado', async () => {
    const { kek, solicitud, concesion } = await escenario();
    await assert.rejects(
      abrirConcesion(kek, { vaultId: VAULT, userId: USER, solicitud, concesion: { ...concesion, keyVersion: 2 } }),
      ErrorDescifrado,
    );
  });
});
