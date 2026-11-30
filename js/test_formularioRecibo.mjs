// Pruebas de regresion para js/formularioRecibo.js -- auditoria 2026-11-29, punto 5 y su
// seguimiento (todos los campos que el recibo llena, en ambas ramas: comercial y domestica).
//   node js/test_formularioRecibo.mjs
//
// Regla: un estudio contiene SOLO los datos de su propio recibo. Si el recibo nuevo no
// detecta un campo, NO se hereda el valor del recibo anterior: queda en su valor neutral
// (o en blanco/cero). Lo que el usuario tecleo a mano en esta sesion se respeta.
//
// El modulo toca el DOM solo a traves de document.getElementById / querySelector /
// querySelectorAll / addEventListener, asi que aqui se simula un DOM minimo ANTES de importarlo,
// y se ejecuta la funcion real llenarFormularioDesdeReciboCampos() (no una copia).

const elementos = new Map();
const radios = new Map(); // nombre -> [{ value, checked }]
const listenersDocumento = [];
function elementoFalso(id) {
  return { id, value: '', checked: false, disabled: false, hidden: false, dispatchEvent() { return true; } };
}
globalThis.document = {
  getElementById(id) {
    if (!elementos.has(id)) elementos.set(id, elementoFalso(id));
    return elementos.get(id);
  },
  querySelector(sel) {
    const m = /^input\[name="(\w+)"\]\[value="(\w+)"\]$/.exec(sel);
    if (!m) return null;
    return (radios.get(m[1]) || []).find((r) => r.value === m[2]) || null;
  },
  querySelectorAll(sel) {
    const m = /^input\[name="(\w+)"\]$/.exec(sel);
    return m ? (radios.get(m[1]) || []) : [];
  },
  addEventListener(tipo, fn) { listenersDocumento.push({ tipo, fn }); },
};
// Radios de demanda: dos grupos, "demanda" y "mercado" cada uno (como en index.html).
for (const nombre of ['rkDist', 'rkCap']) {
  radios.set(nombre, [{ value: 'demanda', checked: true }, { value: 'mercado', checked: false }]);
}

const { llenarFormularioDesdeReciboCampos, valorCargoAlLeerRecibo } = await import('./formularioRecibo.js');
const $ = (id) => document.getElementById(id);
const radioMarcado = (nombre) => (radios.get(nombre).find((r) => r.checked) || {}).value ?? null;

let fallos = 0;
function assertIgual(nombre, real, esperado) {
  const ok = real === esperado;
  console.log(`${ok ? 'ok   ' : 'FALLO'} ${nombre}${ok ? '' : `: real=${JSON.stringify(real)} esperado=${JSON.stringify(esperado)}`}`);
  if (!ok) fallos++;
}

// Recibo comercial (GDMTO) con todos los conceptos detectados.
function reciboCompleto(sobrescribir = {}) {
  return {
    tarifa: 'GDMTO', periodo_dias: 30, periodo_kwh: 400, dap: 300,
    suministro: 353, distribucion: 951, transmision: 432, cenace: 18, energia: 3182,
    capacidad: 2134, scnmem: 16, bt_monto: 500, bonus_monto: 200, recargo_fp_monto: 90,
    rate_kw_detectado: { distribucion: 1, capacidad: 1 }, historial: null,
    ...sobrescribir,
  };
}
// Recibo domestico (tarifa 01) con periodo y dap.
function reciboDomestico(sobrescribir = {}) {
  return { tarifa: '01', periodo_dias: 60, periodo_kwh: 250, dap: 0, historial: null, ...sobrescribir };
}
// Simula que el usuario TECLEA un valor en un campo (evento de usuario real, isTrusted=true).
function usuarioTeclea(id, valor) {
  $(id).value = valor;
  for (const { tipo, fn } of listenersDocumento) {
    if (tipo === 'input') fn({ isTrusted: true, target: { id } });
  }
}

console.log('\n=== Decision pura de un campo al leer un recibo (punto 5) ===');
assertIgual('recibo trae el campo -> se pone su valor', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: 1500, tecleadoAMano: false })), '{"accion":"poner","valor":1500}');
assertIgual('recibo NO trae el campo, no tecleado -> limpiar a 0 (NUNCA el valor viejo)', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: null, tecleadoAMano: false })), '{"accion":"limpiar","valor":0}');
assertIgual('recibo NO trae el campo, pero el usuario lo tecleo -> conservar', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: null, tecleadoAMano: true })), '{"accion":"conservar"}');
assertIgual('un campo que el recibo trae en 0 se pone en 0 (no se trata como ausente)', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: 0, tecleadoAMano: false })), '{"accion":"poner","valor":0}');
assertIgual('valor neutral propio (periodoDias = 30) se usa al limpiar', JSON.stringify(valorCargoAlLeerRecibo({ valorRecibo: null, tecleadoAMano: false, valorNeutral: 30 })), '{"accion":"limpiar","valor":30}');

console.log('\n=== Autollenado comercial: un recibo nuevo sin cargo NO hereda el del anterior (punto 5, prueba c) ===');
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

console.log('\n=== Seguimiento punto 5: periodo, dap, demanda e historial (comercial) ===');
// Primer recibo ya dejo dap=300, periodoKwh=400, periodoDias=30 (reciboCompleto).
llenarFormularioDesdeReciboCampos(reciboCompleto({ dap: null }));
assertIgual('2do recibo sin dap: dap queda en 0, NO en 300 (heredado)', $('dap').value, 0);

llenarFormularioDesdeReciboCampos(reciboCompleto({ periodo_kwh: null }));
assertIgual('2do recibo sin periodo_kwh: periodoKwh queda en 0, NO en 400 (heredado)', $('periodoKwh').value, 0);

llenarFormularioDesdeReciboCampos(reciboCompleto({ periodo_dias: null }));
assertIgual('2do recibo sin periodo_dias: periodoDias vuelve al neutral 30', $('periodoDias').value, 30);

llenarFormularioDesdeReciboCampos(reciboCompleto({ rate_kw_detectado: null }));
assertIgual('2do recibo sin deteccion de demanda: ninguna casilla rkDist marcada (en blanco)', radioMarcado('rkDist'), null);
assertIgual('2do recibo sin deteccion de demanda: ninguna casilla rkCap marcada (en blanco)', radioMarcado('rkCap'), null);

llenarFormularioDesdeReciboCampos(reciboCompleto({ historial: [{ kwh: 1000 }, { kwh: 1100 }] }));
assertIgual('recibo con 2 periodos de historial: hist_nd_1 = 1000', $('hist_nd_1').value, 1000);
assertIgual('recibo con 2 periodos: hist_nd_3 (sobra) queda en blanco', $('hist_nd_3').value, '');
llenarFormularioDesdeReciboCampos(reciboCompleto({ historial: null }));
assertIgual('siguiente recibo SIN historial: hist_nd_1 queda en blanco, NO en 1000 (heredado)', $('hist_nd_1').value, '');

console.log('\n=== Seguimiento punto 5: rama domestica (d_) ===');
llenarFormularioDesdeReciboCampos(reciboDomestico({ dap: 150, periodo_kwh: 320 }));
assertIgual('domestico 1er recibo: d_dap = 150', $('d_dap').value, 150);
assertIgual('domestico 1er recibo: d_periodoKwh = 320', $('d_periodoKwh').value, 320);
llenarFormularioDesdeReciboCampos(reciboDomestico({ dap: null, periodo_kwh: null, periodo_dias: null }));
assertIgual('domestico 2do recibo sin dap: d_dap queda en 0, NO en 150', $('d_dap').value, 0);
assertIgual('domestico 2do recibo sin periodo_kwh: d_periodoKwh queda en 0, NO en 320', $('d_periodoKwh').value, 0);
assertIgual('domestico 2do recibo sin periodo_dias: d_periodoDias vuelve al neutral 60', $('d_periodoDias').value, 60);

console.log('\n=== Tecleado a mano en esta sesion se respeta (punto 5) ===');
usuarioTeclea('c_suministro', 999);
llenarFormularioDesdeReciboCampos(reciboCompleto({ suministro: null }));
assertIgual('suministro tecleado a mano (999) NO se borra aunque el recibo no lo traiga', $('c_suministro').value, 999);
llenarFormularioDesdeReciboCampos(reciboCompleto({ scnmem: null }));
assertIgual('scnmem NO tecleado y ausente en el recibo -> 0 (no heredado)', $('c_scnmem').value, 0);

usuarioTeclea('periodoKwh', 777);
llenarFormularioDesdeReciboCampos(reciboCompleto({ periodo_kwh: null }));
assertIgual('periodoKwh tecleado a mano (777) se conserva si el recibo no lo trae', $('periodoKwh').value, 777);

usuarioTeclea('d_dap', 42);
llenarFormularioDesdeReciboCampos(reciboDomestico({ dap: null }));
assertIgual('d_dap tecleado a mano (42) se conserva si el recibo no lo trae', $('d_dap').value, 42);

console.log('\n' + (fallos === 0 ? 'TODO OK' : `${fallos} FALLOS`));
process.exit(fallos === 0 ? 0 : 1);
