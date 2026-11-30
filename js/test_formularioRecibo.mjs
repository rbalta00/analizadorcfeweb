// Pruebas de regresion para js/formularioRecibo.js -- auditoria 2026-11-29, punto 5.
//   node js/test_formularioRecibo.mjs
//
// Un recibo NUEVO que no detecta un cargo NO debe heredar el monto del recibo anterior del
// mismo estudio (queda en 0). Lo que el usuario tecleo A MANO en esta sesion se respeta.
//
// El modulo toca el DOM solo a traves de document.getElementById / querySelector /
// addEventListener, asi que aqui se simula un DOM minimo ANTES de importarlo, y se ejecuta la
// funcion real llenarFormularioDesdeReciboCampos() (no una copia).

const elementos = new Map();
const listenersDocumento = [];
function elementoFalso(id) {
  return { id, value: '', checked: false, disabled: false, hidden: false, dispatchEvent() { return true; } };
}
globalThis.document = {
  getElementById(id) {
    if (!elementos.has(id)) elementos.set(id, elementoFalso(id));
    return elementos.get(id);
  },
  querySelector() { return null; },
  addEventListener(tipo, fn) { listenersDocumento.push({ tipo, fn }); },
};

const { llenarFormularioDesdeReciboCampos, valorCargoAlLeerRecibo } = await import('./formularioRecibo.js');
const $ = (id) => document.getElementById(id);

let fallos = 0;
function assertIgual(nombre, real, esperado) {
  const ok = real === esperado;
  console.log(`${ok ? 'ok   ' : 'FALLO'} ${nombre}${ok ? '' : `: real=${JSON.stringify(real)} esperado=${JSON.stringify(esperado)}`}`);
  if (!ok) fallos++;
}

// Recibo base de GDMTO con todos los cargos detectados.
function reciboCompleto(sobrescribir = {}) {
  return {
    tarifa: 'GDMTO', periodo_dias: 30, periodo_kwh: 400, dap: 300,
    suministro: 353, distribucion: 951, transmision: 432, cenace: 18, energia: 3182,
    capacidad: 2134, scnmem: 16, bt_monto: 500, bonus_monto: 200, recargo_fp_monto: 90,
    rate_kw_detectado: null, historial: null,
    ...sobrescribir,
  };
}
// Simula que el usuario TECLEA un valor en un campo (evento de usuario real, isTrusted=true).
function usuarioTeclea(id, valor) {
  $(id).value = valor;
  for (const { tipo, fn } of listenersDocumento) {
    if (tipo === 'input') fn({ isTrusted: true, target: { id } });
  }
}

console.log('\n=== Decision pura de un cargo al leer un recibo (punto 5) ===');
assertIgual('recibo trae el cargo -> se pone su valor', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: 1500, tecleadoAMano: false })), '{"accion":"poner","valor":1500}');
assertIgual('recibo NO trae el cargo, no tecleado -> limpiar a 0 (NUNCA el valor viejo)', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: null, tecleadoAMano: false })), '{"accion":"limpiar","valor":0}');
assertIgual('recibo NO trae el cargo, pero el usuario lo tecleo -> conservar', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: null, tecleadoAMano: true })), '{"accion":"conservar"}');
assertIgual('un cargo que el recibo trae en 0 se pone en 0 (no se trata como ausente)', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: 0, tecleadoAMano: false })), '{"accion":"poner","valor":0}');

console.log('\n=== Autollenado: un recibo nuevo sin cargo NO hereda el del anterior (punto 5, prueba c) ===');
llenarFormularioDesdeReciboCampos(reciboCompleto());
assertIgual('1er recibo: capacidad queda con su monto (2134)', $('c_capacidad').value, 2134);
assertIgual('1er recibo: BT queda con su monto (500) y la casilla encendida', $('btMonto').value, 500);
assertIgual('1er recibo: casilla BT encendida', $('traeBt').checked, true);

// 2do recibo del MISMO estudio: NO trae capacidad ni BT.
llenarFormularioDesdeReciboCampos(reciboCompleto({ capacidad: null, bt_monto: null }));
assertIgual('2do recibo sin capacidad: capacidad queda en 0, NO en 2134 (heredado)', $('c_capacidad').value, 0);
assertIgual('2do recibo sin BT: monto BT queda en 0, NO en 500 (heredado)', $('btMonto').value, 0);
assertIgual('2do recibo sin BT: casilla BT apagada', $('traeBt').checked, false);
assertIgual('2do recibo: el resto de cargos SI viene y se pone (suministro 353)', $('c_suministro').value, 353);

console.log('\n=== Cargo tecleado a mano en esta sesion se respeta (punto 5) ===');
usuarioTeclea('c_suministro', 999);
llenarFormularioDesdeReciboCampos(reciboCompleto({ suministro: null }));
assertIgual('suministro tecleado a mano (999) NO se borra aunque el recibo no lo traiga', $('c_suministro').value, 999);
llenarFormularioDesdeReciboCampos(reciboCompleto({ scnmem: null }));
assertIgual('scnmem NO tecleado y ausente en el recibo -> 0 (no heredado)', $('c_scnmem').value, 0);

console.log('\n' + (fallos === 0 ? 'TODO OK' : `${fallos} FALLOS`));
process.exit(fallos === 0 ? 0 : 1);
