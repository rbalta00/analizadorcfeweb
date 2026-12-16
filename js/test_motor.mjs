// Prueba de paridad numerica: mismo caso real (Casa del Abue Sur, GDMTO, YA
// ENTREGADO al cliente) calculado con el motor Python, verificado linea por linea
// contra este port en JS -- incluye bt_pct/fp_bonus_pct (el 2% de baja tension y la
// bonificacion por factor de potencia), que un primer intento de esta prueba dejaba
// en 0.0/0.0 por error: eso daba un ahorro_anual de $48,286.64 en vez del $46,860.76
// real ya entregado -- $1,425.88 de diferencia, nada despreciable. Correr con:
//   node js/test_motor.mjs
//
// Actualizado 2026-11-01: se corrigio un bug real en monthlyE (ver resultado.js) --
// la produccion mensual usada en el flujo estaba inflada 12x (annual en vez de
// mensual), lo que forzaba neta=0 (piso) en TODOS los meses sin importar el consumo
// real de ese mes. El impacto numerico en este caso (28 paneles, cobertura 1.0) fue
// chico pero real: ahorro_anual baja de 46,860.76 a 46,568.16 (-$292.60, -0.6%), VAN
// de 204,742.76 a 201,229.17 (-1.7%), TIR de 16.84% a 16.73%, recuperacion de 6.321 a
// 6.359 años. Los valores esperados de abajo ya reflejan el calculo corregido.
import {
  construirInvoice, construirInvoiceDomestica, pisoDeAhorro, flujoMensualAnual, dimensionarHorasSol,
  normalizarConsumoMensual, presupuestar, costoInversor, flujo25Anios, COSTOS_RESIDENCIAL,
} from './motor.js';

let fallos = 0;
function cerca(nombre, real, esperado, tol = 0.02) {
  const ok = Math.abs(real - esperado) <= tol;
  if (!ok) {
    fallos++;
    console.log(`FALLO ${nombre}: real=${real} esperado=${esperado} diff=${(real - esperado).toFixed(4)}`);
  } else {
    console.log(`ok    ${nombre}: ${real}`);
  }
}

// Datos reales del recibo de Casa del Abue Sur (ya leidos por leer_recibo.py en Python)
const tarifa = 'GDMTO', periodoDias = 32, periodoKwh = 2400.0;
const cargos = { suministro: 353.02, distribucion: 951.6, transmision: 432.24, cenace: 18.24,
                 capacidad: 2134.43, scnmem: 16.56, energia: 3182.4 };
const rateKw = { distribucion: 1.0, capacidad: 1.0 };
const dap = 197.0;
// bt_monto=141.77, bonus_monto=-180.76 del recibo real -> mismas fracciones que calcula
// cotizador_app.py: bt_pct = bt_monto/suma_cargos, fp_bonus_pct = bonus_monto/(suma_cargos+bt_monto)
const sumaCargos = Object.values(cargos).reduce((a, b) => a + b, 0);
const btMonto = 141.77, bonusMonto = 180.76;
const btPct = btMonto / sumaCargos;
const fpBonusPct = bonusMonto / (sumaCargos + btMonto);
cerca('bt_pct', btPct, 0.02000002821475378, 0.0000001);
cerca('fp_bonus_pct', fpBonusPct, 0.025000484076644545, 0.0000001);

const { invoice } = construirInvoice(tarifa, periodoDias, periodoKwh, cargos, rateKw, dap, btPct, fpBonusPct);
const consumoMensual = normalizarConsumoMensual(periodoKwh, periodoDias);
const { n, kwp, genMensual, genAnual } = dimensionarHorasSol(consumoMensual, 605, 1.0, 4.5);
cerca('n paneles', n, 28, 0);
cerca('kwp', kwp, 16.94);
// Auditoria ID 22 (2026-12): la generacion ya NO usa 30.5 dias/mes (366 dias/año) sino 365:
// kWp x horas-sol x 365 = 16.94 x 4.5 x 365 = 27,823.95 kWh/año, mensual = anual / 12.
cerca('gen_mensual', genMensual, 2318.66);
cerca('gen_anual', genAnual, 27823.95);
cerca('gen_anual = kwp x h x 365', genAnual, kwp * 4.5 * 365, 0.01);

// Bug real corregido el 2026-11-01: genAnual/kwp (produccion ANUAL por kWp) estaba
// pasandose como si fuera la produccion MENSUAL por kWp -- inflaba 12x la produccion
// de cada mes en flujoMensualAnual(), forzando neta=0 (piso) en todos los meses sin
// importar el consumo real de ese mes. Ver resultado.js para el detalle completo.
// Los valores de referencia de abajo (flujos/VAN/TIR) vienen del modelo Python original,
// que producia 2325.02 kWh/mes (30.5 dias x 4.5 h x kWp): se conserva esa produccion
// explicitamente para seguir comparando contra esa referencia externa.
const monthlyE = Array(12).fill(2325.02 / kwp);
const pres = presupuestar(n, kwp, 605, COSTOS_RESIDENCIAL);
cerca('directo', pres.directo, 182238.96);
cerca('venta_sin_iva', pres.ventaSinIva, 262424.11);
cerca('iva', pres.iva, 41987.86);
cerca('inversion', pres.inversion, 304411.97);
cerca('materiales suman inversion con iva', pres.materiales.reduce((s, m) => s + m.importeMxn, 0), pres.ventaSinIva);

const dailyKwh = periodoKwh / periodoDias;
const pagoRecurrente = invoice(periodoDias, periodoKwh, false).total;
cerca('pago_recurrente', pagoRecurrente, 8374.42);

const { piso, ahorroMax, pct } = pisoDeAhorro(periodoDias, pagoRecurrente, invoice);
cerca('piso', piso, 4266.08);
cerca('ahorro_max', ahorroMax, 4108.34);
cerca('pct_max', pct, 0.49058203433790043, 0.0001);

const rows = flujoMensualAnual(invoice, dailyKwh, monthlyE, kwp, 1);
// Valores ajustados 2026-11-12: construirInvoice() ahora prorratea el DAP por dias del
// mes proyectado (mismo patron que ya usaba construirInvoiceDomestica()) -- antes usaba
// el DAP del recibo tal cual para cualquier mes, sobre-contandolo en meses mas largos
// que el periodo facturado real (hallazgo de la auditoria por tarifa, caso Corona/PDBT
// con recibo de 62 dias). ahorro_anual no cambia (el DAP es igual en ambos escenarios,
// se cancela en la resta).
cerca('enero pago_sin_solar', rows[0].pagoSinSolarMxn, 8112.71);
cerca('enero pago_con_solar', rows[0].pagoConSolarEstimadoMxn, 4174.56);
cerca('febrero pago_sin_solar', rows[1].pagoSinSolarMxn, 7327.62);

const annualbefore = Math.round(rows.reduce((s, x) => s + x.pagoSinSolarMxn, 0) * 100) / 100;
const annualafter = Math.round(rows.reduce((s, x) => s + x.pagoConSolarEstimadoMxn, 0) * 100) / 100;
const ahorroAnual = Math.round((annualbefore - annualafter) * 100) / 100;
cerca('annualbefore', annualbefore, 95520.71);
cerca('annualafter', annualafter, 48952.55);
cerca('ahorro_anual', ahorroAnual, 46568.16);

const costoInv = costoInversor(pres.materiales);
cerca('costo_inversor', costoInv, 44732.16);

const flujo25 = flujo25Anios(pres.inversion, ahorroAnual, 0.10, 25, 0.04, 0.01, 0.03, 0.005, costoInv);
cerca('van', flujo25.van, 201229.17, 1.0);
cerca('tir', flujo25.tir, 0.1673112049436286, 0.0005);
cerca('recuperacion', flujo25.recuperacionAcumulada, 6.359099821912751, 0.01);

const fila13 = flujo25.flujo.find(x => x.anio === 13);
cerca('flujo13.ahorro', fila13.ahorroMxn, 70204.69);
cerca('flujo13.om', fila13.omMxn, 4340.19);
cerca('flujo13.reposicion', fila13.reposicionMxn, 63777.36);
cerca('flujo13.flujo_neto', fila13.flujoMxn, 2087.14);
cerca('flujo13.acumulado', fila13.acumuladoMxn, 333683.53, 1.0);

const fila1 = flujo25.flujo.find(x => x.anio === 1);
cerca('flujo1.flujo_neto', fila1.flujoMxn, 43524.04);
cerca('flujo1.acumulado', fila1.acumuladoMxn, -260887.93);

const fila25 = flujo25.flujo.find(x => x.anio === 25);
cerca('flujo25.flujo_neto', fila25.flujoMxn, 99650.31, 0.5);
cerca('flujo25.acumulado', fila25.acumuladoMxn, 1329829.75, 2.0);

// Regresion 2026-11-02: los limites de escalon domestico (01/DAC) se prorratean por
// dias/periodoDias. Bug real encontrado -- invoice() se llama por mes (~30 dias)
// dentro de flujoMensualAnual() pero usaba los limites del bimestre completo sin
// prorratear, subvaluando la factura "sin solar" cerca de 8% y el ahorro ~9%.
{
  const escalones = [[300, 1.0], [700, 1.3], [null, 3.7]]; // bimestre de 61 dias
  const invoiceDom = construirInvoiceDomestica(escalones, 61, 50, 0, 0.16);
  const bimestre = invoiceDom(61, 900);
  // 300 kWh * 1.0 + 600 kWh * 1.3 = 1080 (900 kWh agota el tramo basico e intermedio
  // completos, calculado a mano para este escalones/kwh exactos).
  cerca('domestica.bimestre', bimestre.base, 1080, 0.1);
  const mes = invoiceDom(30.5, 450);
  cerca('domestica.mes_es_mitad', mes.base, bimestre.base / 2, 0.1);
}

// Regresion 2026-11-06 (auditoria, hallazgo 7): cargo fijo domestico opcional,
// prorrateado por dias y sujeto a IVA (a diferencia del DAP). Con 0 (default) no debe
// cambiar nada respecto al caso de arriba; con un monto real debe sumarse al base antes
// de IVA y persistir aunque netEnergy sea 0 (no desaparece con paneles).
{
  const escalones = [[300, 1.0], [700, 1.3], [null, 3.7]];
  const conCargoFijo = construirInvoiceDomestica(escalones, 61, 50, 122, 0.16);
  const bimestre = conCargoFijo(61, 900);
  cerca('domestica.cargoFijo.base', bimestre.base, 1080 + 122, 0.1);
  cerca('domestica.cargoFijo.persisteSinConsumo', conCargoFijo(61, 0).base, 122, 0.1);
  const sinCargoFijo = construirInvoiceDomestica(escalones, 61, 50);
  cerca('domestica.sinCargoFijo.defaultEsCero', sinCargoFijo(61, 900).base, 1080, 0.1);
}

console.log('\n' + (fallos === 0 ? 'TODO OK' : `${fallos} FALLOS`));
process.exit(fallos === 0 ? 0 : 1);
