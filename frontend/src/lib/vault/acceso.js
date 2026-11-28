/**
 * Acceso por usuario sin contraseña maestra.
 *
 * Problema que resuelve: la envoltura propia de cada miembro depende de su
 * contraseña de panel y, la primera vez (o tras un reset), sólo podía
 * crearse conociendo la maestra. Aquí el miembro publica una SOLICITUD
 * (pública X25519 + su privada envuelta bajo Argon2id(su contraseña de
 * panel, salt de la bóveda)) y cualquier admin con la bóveda abierta le
 * CONCEDE la DEK cifrada hacia esa pública. Con su contraseña el miembro
 * abre la privada, recupera la DEK y la reenvuelve como envoltura propia.
 *
 * El servidor nunca ve la DEK ni las privadas: sólo públicas y envolturas.
 */

import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { x25519 } from '@noble/curves/ed25519.js';

import { desenvolverClave, envolverClave, PROPOSITOS } from './envelope.js';
import { ETIQUETAS } from './params.js';
import { borrar, concatenar, igualdadConstante, utf8 } from './random.js';

const LARGO = 32;

function exigir32(valor, nombre) {
  if (!(valor instanceof Uint8Array) || valor.length !== LARGO) {
    throw new Error(`${nombre} debe ser un Uint8Array de ${LARGO} bytes`);
  }
  return valor;
}

// El receptor (userId) y las dos públicas van en el HKDF: una concesión
// hecha para un miembro no sirve para otro ni para otra solicitud.
function claveDeConcesion(secreto, efimera, publica, userId) {
  return hkdf(sha256, secreto, concatenar(efimera, publica), utf8(`${ETIQUETAS.acceso}:${userId}`), LARGO);
}

/**
 * Lado del miembro: genera el par X25519 de la solicitud y envuelve la
 * privada bajo su KEK. Sólo salen la pública y la envoltura.
 */
export async function crearSolicitud(kek, { vaultId }) {
  const par = x25519.keygen();
  try {
    const envoltura = await envolverClave(kek, par.secretKey, {
      vaultId,
      keyVersion: 0,
      proposito: PROPOSITOS.acceso,
    });
    return { publica: par.publicKey, envoltura };
  } finally {
    borrar(par.secretKey);
  }
}

/** Lado del admin: envuelve la DEK abierta hacia la pública de la solicitud. */
export async function concederAcceso(dek, { vaultId, keyVersion, userId, publica }) {
  exigir32(publica, 'pública de la solicitud');
  const efimera = x25519.keygen();
  const secreto = x25519.getSharedSecret(efimera.secretKey, publica);
  const clave = claveDeConcesion(secreto, efimera.publicKey, publica, userId);
  try {
    const envoltura = await envolverClave(clave, dek, { vaultId, keyVersion, proposito: PROPOSITOS.concesion });
    return { efimera: efimera.publicKey, envoltura };
  } finally {
    borrar(efimera.secretKey);
    borrar(secreto);
    borrar(clave);
  }
}

/**
 * Lado del miembro: con su KEK abre la privada de la solicitud y, con ella,
 * la DEK concedida. Lanza ErrorDescifrado si la contraseña no corresponde o
 * si la concesión es para otra solicitud.
 */
export async function abrirConcesion(kek, { vaultId, userId, solicitud, concesion }) {
  const privada = await desenvolverClave(kek, solicitud.envoltura, {
    vaultId,
    keyVersion: 0,
    proposito: PROPOSITOS.acceso,
  });
  let secreto = null;
  let clave = null;
  try {
    exigir32(privada, 'privada de la solicitud');
    if (!igualdadConstante(x25519.getPublicKey(privada), exigir32(solicitud.publica, 'pública de la solicitud'))) {
      throw new Error('La solicitud de acceso no corresponde a su clave pública');
    }
    secreto = x25519.getSharedSecret(privada, exigir32(concesion.efimera, 'pública efímera'));
    clave = claveDeConcesion(secreto, concesion.efimera, solicitud.publica, userId);
    return await desenvolverClave(clave, concesion.envoltura, {
      vaultId,
      keyVersion: concesion.keyVersion,
      proposito: PROPOSITOS.concesion,
    });
  } finally {
    borrar(privada);
    borrar(secreto);
    borrar(clave);
  }
}
