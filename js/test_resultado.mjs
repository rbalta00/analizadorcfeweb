// Prueba de regresion para construirResultado() (resultado.js) -- no existia NINGUNA
// prueba automatizada de este archivo hasta ahora (motor.js y recibo.js si la tienen,
// pero la orquestacion que los une no). Se agrega enfocada en el bug real reportado
// por el usuario 2026-11-18: "la facturacion de PDBT no es mensual, revisala" --
// diasPorPeriodoHistorial asumia tarifa mensual para CUALQUIER tarifa que no fuera
// domestica/01/DAC, pero PDBT puede facturarse bimestral en la practica (confirmado
// con 2 recibos reales de PDBT en este proyecto: uno ~32 dias, otro -- COBAEB Plantel
// 26 -- de 62 dias). El fix usa el periodoDias REAL de este recibo en vez de adivinar
// por tarifa.
import { construirResultado } from './resultado.js';
import { COSTOS_COMERCIAL } from './motor.js';

let fallos = 0;
function assertCerca(nombre, real, esperado, tolerancia = 0.5) {
  const ok = Math.abs(real - esperado) <= tolerancia;
  console.log(`${ok ? 'ok   ' : 'FALLO'} ${nombre}: real=${real} esperado~=${esperado}`);
  if (!ok) fallos++;
}

// PDBT bimestral (como COBAEB Plantel 26, periodo real de 62 dias) con 3 periodos de
// historial reales (~11,000 kWh cada uno, el consumo real que cubre CADA bimestre
// completo -- NO un consumo mensual). Si diasPorPeriodoHistorial tratara cada entrada
// como si fuera de ~30.5 dias (el bug original), el consumo mensual normalizado
// saldria DOBLE del real (11,000 kWh/mes en vez de ~5,400 kWh/mes).
const inputPdbtBimestral = {
  titular: 'Cliente PDBT bimestral de prueba', domicilio: 'Dom.', noServicio: '000',
  tarifa: 'PDBT', esDomestica: false,
  periodoDias: 62, periodoKwh: 11000, dap: 197,
  cargos: { suministro: 335.36, distribucion: 2424.78, transmision: 1195.13, cenace: 50.44, energia: 17019.29, capacidad: 4652.79, scnmem: 45.79 },
  rateKw: { distribucion: 0, capacidad: 0 }, btPct: 0, fpBonusPct: 0, recargoFpPct: 0,
  moduloWp: 605, cobertura: 1.0, horasUtiles: 4.5, costos: COSTOS_COMERCIAL, escalamientoPct: 4,
  escalones: null, dapDomestica: null, cargoFijoDomestica: null,
  leido: null, inmueble: null, aplicaIsr: false, tasaIsrPct: 0,
  // El ULTIMO periodo del historial coincide a proposito con periodoKwh (asi es en la
  // realidad: el periodo que se factura ahora normalmente YA es el ultimo dato del
  // historial impreso) -- construirResultado() reemplaza el ultimo con periodoKwh de
  // cualquier forma (ver comentario "el ULTIMO periodo del historial..." en
  // resultado.js), evita que ese reemplazo silencioso descuadre el calculo esperado.
  historialManual: [11000, 11200, 11000], // 3 periodos bimestrales reales
  vigenciaDias: 15,
};
const rPdbt = construirResultado(inputPdbtBimestral);
// Consumo mensual esperado: promedio del historial (~11,066.67) normalizado de 62 a
// 30.5 dias -- NO el valor crudo del historial sin escalar.
const promedioHistorialCrudo = (11000 + 11200 + 11000) / 3;
const consumoMensualEsperado = promedioHistorialCrudo / 2; // bimestral = 2 meses -> ~5,533.33 kWh/mes (2026-12: sin factor de dias)
console.log('\n=== PDBT bimestral (COBAEB-like, periodoDias=62) ===');
assertCerca('n paneles (debe reflejar ~5,414 kWh/mes, NO ~11,000 kWh/mes)',
  rPdbt.n, Math.ceil(consumoMensualEsperado * 0.995 / (605 / 1000 * (365 / 12) * 4.5)), 1);
assertCerca('annualKwh (consumo anual extrapolado) es del orden de 65,000 kWh, no 130,000',
  rPdbt.annualKwh, consumoMensualEsperado * 12, 2000);

// Mismo historial, pero para una tarifa mensual real (GDMTO, periodoDias=31) -- debe
// seguir normalizando igual que antes del fix (periodoDias=31≈DIAS_MES_REF=30.5, casi
// sin cambio), para confirmar que el fix no rompe el caso ya validado.
const inputGdmtoMensual = { ...inputPdbtBimestral, tarifa: 'GDMTO', periodoDias: 31, periodoKwh: 2400,
  cargos: { suministro: 353.02, distribucion: 951.6, transmision: 432.24, cenace: 18.24, energia: 3182.4, capacidad: 2134.43, scnmem: 16.56 },
  rateKw: { distribucion: 1, capacidad: 1 }, historialManual: [1920, 400, 2400] }; // ultimo = periodoKwh
const rGdmto = construirResultado(inputGdmtoMensual);
const consumoMensualEsperadoGdmto = ((1920 + 400 + 2400) / 3); // mensual = 1 mes: el promedio crudo (una sola cifra)
console.log('\n=== GDMTO mensual (ya validado, no debe cambiar con el fix) ===');
assertCerca('annualKwh GDMTO sigue coherente (periodoDias≈DIAS_MES_REF, cambio minimo)',
  rGdmto.annualKwh, consumoMensualEsperadoGdmto * 12, 1);

// ---- Auditoria 2026-11-29, punto 1: regla del ULTIMO renglon del historial ----
// Un recibo con historial impreso "por rango": el ultimo renglon es el periodo ANTERIOR
// completo. Se reemplaza con periodoKwh SOLO si el recibo trae un periodo de cierre valido
// y ese renglon ES el periodo actual. Sin periodo de cierre valido -> SIEMPRE reemplazar.
const HIST_RANGO = [
  { mes: 'ENE', anio: 2026, kwh: 1000 },
  { mes: 'FEB', anio: 2026, kwh: 1100 },
  { mes: 'MAR', anio: 2026, kwh: 1200 },
];
const baseHistorial = { ...inputGdmtoMensual, historialManual: null, periodoDias: 30, periodoKwh: 999 };
const ultimoKwhMostrado = (r) => r.historial[r.historial.length - 1].kwh;

console.log('\n=== Historial: ultimo renglon vs periodo de cierre (punto 1) ===');
// (a1) el ultimo renglon (MAR) es DISTINTO del periodo actual (ABR) -> NO se reemplaza
const rDistinto = construirResultado({ ...baseHistorial, leido: { historial: HIST_RANGO, periodo_fin_mes: 'ABR', periodo_fin_anio: 2026 } });
assertCerca('(a1) ultimo renglon != periodo actual: NO se reemplaza (queda 1200, no 999)', ultimoKwhMostrado(rDistinto), 1200, 0);
// (a2) historial leido SIN periodo_fin_mes/anio -> SIEMPRE se reemplaza el ultimo renglon
const rSinFin = construirResultado({ ...baseHistorial, leido: { historial: HIST_RANGO, periodo_fin_mes: null, periodo_fin_anio: null } });
assertCerca('(a2) historial sin periodo de cierre valido: SE reemplaza (queda 999)', ultimoKwhMostrado(rSinFin), 999, 0);
// (a3) periodo de cierre valido y ES el ultimo renglon -> se reemplaza (comportamiento de siempre)
const rMismo = construirResultado({ ...baseHistorial, leido: { historial: HIST_RANGO, periodo_fin_mes: 'MAR', periodo_fin_anio: 2026 } });
assertCerca('(a3) ultimo renglon == periodo actual: SE reemplaza (queda 999)', ultimoKwhMostrado(rMismo), 999, 0);

// ---- Auditoria ID 22 (2026-12): regresion con los datos del estudio ID 22 (GDMTO) ----
{
  const cargos22 = { suministro: 330.95, distribucion: 1594.36, transmision: 904.64, cenace: 38.17, energia: 6399.3, capacidad: 4059.75, scnmem: 34.66 };
  const base22 = 13361.83, bt22 = 267.23, fp22 = 95.41;
  const r22 = construirResultado({
    titular: 'SISTEMA DIF ESTATAL', domicilio: 'x', noServicio: '257240501652', tarifa: 'GDMTO', esDomestica: false,
    periodoDias: 30, periodoKwh: 5023, dap: 87.37, cargos: cargos22, rateKw: { distribucion: 1, capacidad: 1 },
    btPct: bt22 / base22, fpBonusPct: 0, recargoFpPct: fp22 / (base22 + bt22),
    moduloWp: 605, cobertura: 1, horasUtiles: 4.5, costos: COSTOS_COMERCIAL, escalamientoPct: 4,
    leido: null, inmueble: {}, aplicaIsr: false, tasaIsrPct: 30,
    historialManual: [4722, 5374, 4881, 4556, 4694, 5121, 4245, 4405, 5056, 4481, 5134, 5023],
    fechaBaseVigencia: '2026-11-14T16:10:28.325Z',
  });
  console.log('\n=== ID 22 (auditoria): facturacion, pago recurrente, generacion, piso, payback neto ===');
  assertCerca('ID22 facturacion del periodo', r22.facturacionPeriodo, 15920.39, 0.005);
  assertCerca('ID22 subtotal', r22.facturaDetalle.subtotal, 13724.47, 0.005);
  assertCerca('ID22 IVA', r22.facturaDetalle.iva, 2195.92, 0.005);
  assertCerca('ID22 pago recurrente = facturacion + DAP', r22.pagoRecurrentePeriodo, 16007.76, 0.005);
  assertCerca('ID22 paneles', r22.n, 58, 0);
  assertCerca('ID22 inversion', r22.investment, 638977.37, 0.005);
  assertCerca('ID22 generacion anual 365 dias', r22.gen, 57635, 1);
  assertCerca('ID22 consumo mensual unico', r22.consumoMensualKwh, 4807.67, 0.01);
  assertCerca('ID22 consumo anual = 12 x mensual', r22.annualKwh, 57692, 0.01);
  assertCerca('ID22 tarifa variable unica', r22.tarifaVariableKwh, 1.4686, 0.0001);
  assertCerca('ID22 piso', r22.pisoPeriodo, 7168.89, 0.005);
  assertCerca('ID22 ahorro anual ~ $98,960 (±0.2%)', r22.ahorroAnual, 98960, 200);
  assertCerca('ID22 payback neto = inversion / (ahorro - mantenimiento)', r22.payback, 638977.37 / (r22.ahorroAnual - r22.om1), 0.0001);
  assertCerca('ID22 payback neto ~ 6.9 anios', r22.payback, 6.9, 0.05);
  const bajoPiso = r22.rows.filter(x => x.pagoConSolarEstimadoMxn < 7168.89 - 0.005);
  assertCerca('ID22 ningun mes con paneles bajo el piso', bajoPiso.length, 0, 0);
  assertCerca('ID22 febrero con paneles = piso', r22.rows[1].pagoConSolarEstimadoMxn, 7168.89, 0.005);
}

console.log('\n' + (fallos === 0 ? 'TODO OK' : `${fallos} FALLOS`));
process.exit(fallos === 0 ? 0 : 1);
