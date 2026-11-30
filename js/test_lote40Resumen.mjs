// Pruebas de regresion para js/lote40Resumen.js -- auditoria 2026-11-29, puntos 2 y 6.
//   node js/test_lote40Resumen.mjs
//
// Cubren: (b) el CSV, los totales y el texto del ZIP incluyen anexados e independientes,
// con los montos SEPARADOS por origen (nunca mezclados con los 40 originales); la
// subcarpeta de cada origen dentro del ZIP; y (d) el cache del PDF/Excel: una version de
// formato distinta cambia la huella (fuerza regenerar), y la version vigente es la 2.
import {
  montosPorOrigen, construirCsvLote, textoTotalesPorOrigen, subcarpetaOrigenZip,
  etiquetaOrigenFila, fingerprintProyecto, VERSION_FORMATO_ANALISIS,
} from './lote40Resumen.js';

let fallos = 0;
function assertIgual(nombre, real, esperado) {
  const ok = real === esperado;
  console.log(`${ok ? 'ok   ' : 'FALLO'} ${nombre}${ok ? '' : `: real=${JSON.stringify(real)} esperado=${JSON.stringify(esperado)}`}`);
  if (!ok) fallos++;
}
function assertVerdadero(nombre, cond, detalle = '') {
  console.log(`${cond ? 'ok   ' : 'FALLO'} ${nombre}${!cond && detalle ? `: ${detalle}` : ''}`);
  if (!cond) fallos++;
}

// Un servicio original (de los 40), uno anexado y uno independiente, todos ya calculados.
const original = {
  def: { id: '1', inmueble: 'Casa Original', rpu: '111111111111', tarifaDelRecibo: 'GDMTO' },
  cliente: { nombre: 'Cliente Uno' },
  proyecto: { nombre: '111111111111 Casa', ultimaInversionTotal: 100000, ultimoAhorroAnual: 5000, actualizadoEn: '2026-11-01T00:00:00Z' },
};
const anexado = {
  def: { id: '41', inmueble: 'Anexo Nuevo', rpu: '222222222222', tarifaDelRecibo: 'GDMTO' },
  cliente: null,
  proyecto: { nombre: '222222222222 Anexo', ultimaInversionTotal: 50000, ultimoAhorroAnual: 2500, actualizadoEn: '2026-11-02T00:00:00Z' },
  extraInfo: { id: 'x1', modo: 'anexado' },
};
const independiente = {
  def: { id: '1', inmueble: 'Local Independiente', rpu: '333333333333', tarifaDelRecibo: 'GDMTO' },
  cliente: null,
  proyecto: { nombre: '333333333333 Local', ultimaInversionTotal: 70000, ultimoAhorroAnual: 3000, actualizadoEn: '2026-11-03T00:00:00Z' },
  extraInfo: { id: 'x2', modo: 'independiente' },
};
const originales = [original];
const anexados = [anexado];
const independientes = [independiente];
const todas = [...originales, ...anexados, ...independientes];
const grupos = [{ tarifa: 'GDMTO', etiqueta: 'GDMTO', filas: todas }];

console.log('\n=== Totales separados por origen (punto 2) ===');
const montos = montosPorOrigen(originales, anexados, independientes);
const por = Object.fromEntries(montos.map((m) => [m.origen, m]));
assertIgual('originales: inversion = solo los 40 (100000)', por['Original (40)'].inversion, 100000);
assertIgual('originales: ahorro = solo los 40 (5000)', por['Original (40)'].ahorro, 5000);
assertIgual('anexados: inversion separada (50000), NO sumada a los 40', por['Anexados'].inversion, 50000);
assertIgual('independientes: inversion separada (70000), NO sumada a los 40', por['Independientes'].inversion, 70000);
assertIgual('anexados: ahorro separado (2500)', por['Anexados'].ahorro, 2500);
assertIgual('independientes: ahorro separado (3000)', por['Independientes'].ahorro, 3000);
assertIgual('ningun origen cuenta a los de otro origen (3 origenes, 1 servicio c/u)',
  montos.map((m) => m.servicios).join(','), '1,1,1');

console.log('\n=== CSV del lote incluye los 3 origenes (punto 2) ===');
const csv = construirCsvLote(grupos, { originales, anexados, independientes });
const lineas = csv.split('\r\n');
assertVerdadero('el encabezado termina en la columna "Origen"', lineas[0].endsWith(',Origen'), lineas[0].slice(-40));
const filasDatos = lineas.filter((l) => /^(1|41|1),/.test(l) && !l.startsWith('Totales'));
assertIgual('hay 3 renglones de datos (uno por servicio, de los 3 origenes)', filasDatos.length, 3);
assertVerdadero('el anexado sale con origen "Anexado"', lineas.some((l) => l.startsWith('41,') && l.endsWith(',Anexado')));
assertVerdadero('el independiente sale con origen "Independiente"', lineas.some((l) => l.includes('Local Independiente') && l.endsWith(',Independiente')));
assertVerdadero('el original sale con origen "Original (40)"', lineas.some((l) => l.includes('Casa Original') && l.endsWith(',Original (40)')));
assertVerdadero('bloque de totales por origen: originales separados', lineas.includes('Original (40),1,1,100000,5000'), lineas.slice(-4).join(' | '));
assertVerdadero('bloque de totales por origen: anexados separados', lineas.includes('Anexados,1,1,50000,2500'));
assertVerdadero('bloque de totales por origen: independientes separados', lineas.includes('Independientes,1,1,70000,3000'));

console.log('\n=== ZIP: subcarpeta por origen y totales por origen (punto 2) ===');
assertIgual('original va directo bajo la tarifa (ruta de siempre)', subcarpetaOrigenZip(original), '');
assertIgual('anexado va en subcarpeta "Anexados/"', subcarpetaOrigenZip(anexado), 'Anexados/');
assertIgual('independiente va en subcarpeta "Independientes/"', subcarpetaOrigenZip(independiente), 'Independientes/');
assertIgual('etiqueta de origen del anexado', etiquetaOrigenFila(anexado), 'Anexado');
assertIgual('etiqueta de origen del independiente', etiquetaOrigenFila(independiente), 'Independiente');
const txt = textoTotalesPorOrigen(todas, 'GDMTO');
assertVerdadero('totales.txt: renglon de anexados con su propio monto',
  txt.includes('Anexados: 1 servicio(s) en este ZIP, 1 calculado(s) · inversión $50,000.00 · ahorro anual $2,500.00'), txt);
assertVerdadero('totales.txt: renglon de independientes con su propio monto',
  txt.includes('Independientes: 1 servicio(s) en este ZIP, 1 calculado(s) · inversión $70,000.00 · ahorro anual $3,000.00'));
assertVerdadero('totales.txt: renglon de los 40 originales con su propio monto',
  txt.includes('Original (40): 1 servicio(s) en este ZIP, 1 calculado(s) · inversión $100,000.00 · ahorro anual $5,000.00'));

console.log('\n=== Cache del PDF/Excel: VERSION_FORMATO_ANALISIS (punto 6, prueba d) ===');
const proyectoPrueba = { nombre: 'P', formulario: { tarifa: 'GDMTO', periodoKwh: 400 }, ultimaInversionTotal: 100000 };
assertIgual('la version vigente es 2 (se subio por el cambio de 9cf4b17)', VERSION_FORMATO_ANALISIS, 2);
assertVerdadero('cambiar la version cambia la huella (fuerza regenerar el PDF/Excel)',
  fingerprintProyecto(proyectoPrueba, 1) !== fingerprintProyecto(proyectoPrueba, 2));
assertIgual('la huella por defecto usa la version vigente',
  fingerprintProyecto(proyectoPrueba), fingerprintProyecto(proyectoPrueba, VERSION_FORMATO_ANALISIS));
assertIgual('la huella es estable con los mismos datos',
  fingerprintProyecto(proyectoPrueba), fingerprintProyecto({ ...proyectoPrueba }));
assertIgual('actualizadoEn NO altera la huella (bookkeeping excluido)',
  fingerprintProyecto({ ...proyectoPrueba, actualizadoEn: '2026-01-01' }), fingerprintProyecto(proyectoPrueba));
assertVerdadero('un cambio real de datos SI altera la huella',
  fingerprintProyecto({ ...proyectoPrueba, ultimaInversionTotal: 1 }) !== fingerprintProyecto(proyectoPrueba));

console.log('\n' + (fallos === 0 ? 'TODO OK' : `${fallos} FALLOS`));
process.exit(fallos === 0 ? 0 : 1);
