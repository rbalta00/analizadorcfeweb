// Arma el objeto `r` completo (misma forma que st.session_state.resultado en
// cotizador_app.py) a partir de los datos capturados -- fuente unica usada por la
// vista de 21 secciones (secciones.js) Y por el generador de PDF (propuesta.js), para
// que nunca se desincronicen (ver seccion 13 del encargo: "todas las tarjetas,
// graficas, tablas y exportaciones deben usar la misma fuente de calculo").
import {
  construirInvoice, construirInvoiceDomestica, pisoDeAhorro, flujoMensualAnual, agruparBimestral,
  dimensionarHorasSol, normalizarConsumoMensual, presupuestar, costoInversor, flujo25Anios, R,
  DIAS_MES_REF, DIAS_ANIO_REF, mesesPorPeriodo,
} from './motor.js';
import { generarNotas } from './notas.js';
import { fechaEstudioEs, diferenciaRedondeada } from './util.js';

// Año de calendario de referencia SIN bisiesto: la proyeccion se hace siempre con 365 dias
// (generacion = kWp x horas-sol x 365), asi consumo y generacion anuales usan la misma base.
const ANIO_NO_BISIESTO = 2027;

export function construirResultado(input) {
  const {
    titular, domicilio, noServicio, tarifa, esDomestica,
    periodoDias, periodoKwh, dap, cargos, rateKw, btPct, fpBonusPct, recargoFpPct,
    moduloWp, cobertura, horasUtiles, costos, escalamientoPct,
    escalones, dapDomestica, cargoFijoDomestica,
    leido, inmueble, aplicaIsr, tasaIsrPct, historialManual, fechaBaseVigencia, reciboDatos: reciboDatosManual,
  } = input;

  // Hallazgo real, reportado por el usuario 2026-11-18 ("este dato sigue saliendo
  // mal"): "Estudio del [fecha]" se calculaba con `new Date()` -- HOY, el momento
  // exacto de este calculo -- sin importar cuándo se creó realmente la estudio. Cada
  // vez que se reabría/recalculaba un proyecto viejo (otro día), la fecha se recorría
  // sola hacia adelante y "Estudio del..." mentía diciendo que se había hecho hoy
  // mismo. Ahora se ancla a la fecha real de creación de la estudio
  // (proyecto.creadoEn, o proyecto.entregadaEn si ya se congeló/entregó -- ver
  // app.js/vistaPreviaComun.js), con `new Date()` solo como respaldo si no se tiene
  // esa fecha (compatibilidad con llamadas/pruebas que no la pasan).
  const fechaBaseParsed = fechaBaseVigencia ? new Date(fechaBaseVigencia) : null;
  const fechaBase = (fechaBaseParsed && !isNaN(fechaBaseParsed.getTime())) ? fechaBaseParsed : new Date();

  let invoice, meta, pagoRecurrentePeriodo, piso, ahorroMax, pctMax, cargosFinal, facturaDetalle;
  if (!esDomestica) {
    const construido = construirInvoice(tarifa, periodoDias, periodoKwh, cargos, rateKw, dap, btPct, fpBonusPct, recargoFpPct || 0);
    invoice = construido.invoice; meta = construido.meta;
    // facturaDetalle: el desglose REAL que ya calcula invoice() (base/bt/bonus/subtotal/
    // iva/dap/total) -- expuesto en `r` para que secciones.js pueda mostrar el paso a paso
    // de "como se calculo" con los numeros EXACTOS que ya uso el motor, en vez de que la
    // vista reconstruya la aritmetica por su cuenta (riesgo de desincronizarse con
    // motor.js). Pedido del usuario, 2026-11-01: el bloque "como se calculo" seguia sin
    // ser claro -- la causa real era que mezclaba formula+sustitucion en una sola frase
    // densa; con este desglose la vista puede armar una tabla paso-por-paso en vez de prosa.
    facturaDetalle = invoice(periodoDias, periodoKwh, false);
    pagoRecurrentePeriodo = facturaDetalle.total;
    const pisoCalc = pisoDeAhorro(periodoDias, pagoRecurrentePeriodo, invoice);
    piso = pisoCalc.piso; ahorroMax = pisoCalc.ahorroMax; pctMax = pisoCalc.pct;
    cargosFinal = cargos;
  } else {
    invoice = construirInvoiceDomestica(escalones, periodoDias, dapDomestica, cargoFijoDomestica || 0);
    facturaDetalle = invoice(periodoDias, periodoKwh, false);
    pagoRecurrentePeriodo = facturaDetalle.total;
    piso = invoice(periodoDias, 0, true).total;
    ahorroMax = pagoRecurrentePeriodo - piso;
    pctMax = pagoRecurrentePeriodo ? ahorroMax / pagoRecurrentePeriodo : 0;
    // Hallazgo real de la revisión integral 2026-11-25: facturaDetalle.cargoFijo (motor.js,
    // construirInvoiceDomestica) ya se prorratea por días SIN depender de netEnergy -- es un
    // piso real que NO baja con la energía solar, exactamente igual que Suministro en las
    // tarifas con demanda -- y pisoDeAhorro() ya lo refleja correctamente en r.pisoPeriodo.
    // Pero antes, cuando cargoFijoDomestica traía un monto > 0, `meta.reducibles`/
    // `meta.noReducibles` (la fuente de la doctrina de "qué cargos pueden disminuir" en §4,
    // tarifaDoctrina.js/secciones.js/propuesta.js) seguían diciendo "reducibles: ['energia'],
    // noReducibles: []" -- es decir, el texto/tabla afirmaba que TODO baja con los paneles,
    // contradiciendo el propio piso ya calculado. Separar el cargo fijo de 'energia' aquí
    // (única fuente para pantalla/PDF/Excel, todos leen r.meta/r.cargos de forma genérica)
    // cierra el hueco sin tocar ningún cálculo real -- facturaDetalle.total/piso/ahorroMax
    // son exactamente los mismos números de siempre.
    const tieneCargoFijoDom = Math.abs(facturaDetalle.cargoFijo || 0) > 1e-9;
    cargosFinal = tieneCargoFijoDom
      ? { energia: R(facturaDetalle.base - facturaDetalle.cargoFijo), cargoFijo: facturaDetalle.cargoFijo }
      : { energia: facturaDetalle.base };
    meta = { tieneDemandaContratada: false, reducibles: ['energia'], noReducibles: tieneCargoFijoDom ? ['cargoFijo'] : [] };
  }

  // Consumo base para dimensionar: se promedian TODOS los periodos de historial
  // capturados (a mano o detectados del recibo), normalizados a kWh/mes antes de
  // promediar -- asi ningun periodo pesa mas que otro solo por tener mas o menos dias.
  // Sin historial capturado, se usa el periodo que se esta facturando ahora (el unico
  // dato real disponible).
  //
  // diasPorPeriodoHistorial -- CORREGIDO 2026-11-18, reportado por el usuario ("la
  // facturacion de PDBT no es mensual, revisala"): esto asumia que CUALQUIER tarifa no
  // domestica se factura mensual (~30.5 dias) y solo domestica/01/DAC es bimestral
  // (~61 dias) -- PDBT resulto ser el caso real que rompe ese supuesto. Dos recibos
  // reales de PDBT en este proyecto traen periodos MUY distintos: uno de ~32 dias
  // (mensual) y otro (COBAEB Plantel 26) de 62 dias (bimestral) -- confirmado tambien
  // por fuentes externas, que no coinciden entre si sobre si PDBT es mensual o
  // bimestral en general (aparentemente varia por cliente/medidor, no es fijo por
  // tarifa). En vez de adivinar una regla fija por tarifa que ya se demostro
  // incorrecta para PDBT, se usa el periodo REAL de ESTE mismo recibo (`periodoDias`,
  // que ya refleja la cadencia real de facturacion de este cliente en particular, sea
  // cual sea) como base para normalizar cada entrada del historial -- mas preciso que
  // cualquier regla fija, y no depende de acertarle a la cadencia "tipica" de una
  // tarifa que en la practica puede variar.
  //
  // Diseño corregido 2026-11-01, dos veces, a pedido explicito del usuario: un primer
  // intento exigia un minimo de 3 periodos de historial antes de confiar en su promedio; un
  // segundo intento comparaba el periodo facturado contra el historial parcial y usaba el
  // mayor de los dos; un tercer intento agregaba el periodo facturado actual como un dato
  // MAS junto con el historial, sin importar cuantos periodos de historial hubiera. Ese
  // tercer intento resulto en una inconsistencia real: el recibo de CFE normalmente YA
  // incluye el periodo mas reciente como el ultimo dato de su propio historial impreso, asi
  // que sumar el periodo actual por separado lo contaba DOS VECES -- visible como un
  // desajuste real (13 periodos en la formula de la seccion 5/6 contra 12 en la grafica de
  // la seccion 7, que solo usa el historial). Diseño final: el historial, cuando existe, ES
  // la fuente completa (incluye el periodo actual si el recibo lo imprime asi); el periodo
  // facturado por separado solo se usa cuando NO hay ningun historial capturado.
    const historialOcr = (leido && leido.historial) ? leido.historial.map(h => h.kwh) : null;
  const historialUsadoCrudo = (historialManual && historialManual.length) ? historialManual : historialOcr;
  // El ULTIMO periodo del historial (impreso en el recibo, o copiado a las casillas al
  // leerlo) es el MISMO periodo que se esta facturando ahora -- si se corrige "kWh del
  // período" a mano en el formulario (porque el OCR lo leyo mal, o por cualquier motivo),
  // esa correccion tiene que reflejarse aqui tambien. Sin esto, la correccion "no hacia
  // nada" porque el promedio seguia usando el valor viejo que quedo en la ultima casilla
  // del historial, sin tocar (bug real reportado por el usuario, 2026-11-01: "por que
  // siguen afectando cuando cambio... los kwh del periodo").
  //
  // CORREGIDO 2026-11-24 ("historial no reemplazar el ultimo"): lo de arriba solo es
  // cierto para el formato de tabla MENSUAL "CONSUMO HISTORICO" (su ultimo renglon ES
  // el periodo facturado, por construccion). En el formato "por rango" (leido del
  // recibo con fechas "del X al Y") el ultimo renglon es el periodo COMPLETO ANTERIOR
  // -- el periodo actual nunca viene impreso en esa tabla -- asi que reemplazarlo
  // SIEMPRE borraba un periodo real (bug confirmado con Paseo Bravo/COBAEP: su
  // promedio salia movido, 33/34 paneles en vez de los correctos). Se decide
  // comparando el mes/anio del ULTIMO renglon de `leido.historial` (con fechas, el
  // mismo que alimenta historialOcr y -- recortado solo por el frente, nunca por la
  // cola -- la grilla de historialManual via aplicarGridHistorial en
  // formularioRecibo.js, asi que comparten siempre el mismo ultimo renglon) contra el
  // mes/anio de CIERRE del periodo facturado actual (`leido.periodo_fin_mes/anio`,
  // leido del mismo recibo). Sin esa informacion (captura 100% manual, sin recibo
  // leido -- o un recibo viejo leido antes de que estos 2 campos existieran, o un
  // recibo con historial pero sin periodo de cierre valido) la regla es REEMPLAZAR
  // SIEMPRE el ultimo renglon. Corregido 2026-11-29 (auditoria, punto 1): antes, un
  // recibo con historial pero SIN periodo_fin_mes/anio validos no reemplazaba nunca el
  // ultimo renglon (la comparacion daba false), contradiciendo esta regla.
  const ultimoHistorialConFecha = (leido && leido.historial && leido.historial.length)
    ? leido.historial[leido.historial.length - 1] : null;
  const periodoFinValido = !!leido &&
    leido.periodo_fin_mes != null && leido.periodo_fin_mes !== '' &&
    leido.periodo_fin_anio != null && leido.periodo_fin_anio !== '' &&
    Number.isFinite(Number(leido.periodo_fin_anio));
  const debeReemplazarUltimoDeHistorial = (ultimoHistorialConFecha && periodoFinValido)
    ? (ultimoHistorialConFecha.mes === leido.periodo_fin_mes &&
       Number(ultimoHistorialConFecha.anio) === Number(leido.periodo_fin_anio))
    : true;
  const historialUsado = (historialUsadoCrudo && historialUsadoCrudo.length)
    ? (debeReemplazarUltimoDeHistorial ? [...historialUsadoCrudo.slice(0, -1), periodoKwh] : historialUsadoCrudo)
    : historialUsadoCrudo;
  // UNA sola cifra de consumo mensual de referencia para TODO el documento (auditoria ID 22,
  // 2026-12): promedio de los periodos del historial dividido entre los meses que cubre cada
  // periodo (1 = mensual, 2 = bimestral). Sin historial capturado se usa el unico periodo
  // disponible (periodoKwh / meses del periodo) y los textos lo dicen asi -- nunca se afirma
  // un "promedio de 12 periodos" que no existe. El consumo anual es exactamente 12 x esta cifra.
  const mesesPeriodo = mesesPorPeriodo(periodoDias);
  const hayHistorial = !!(historialUsado && historialUsado.length);
  const consumosMensuales = hayHistorial
    ? historialUsado.map(kwh => kwh / mesesPeriodo)
    : [periodoKwh / mesesPeriodo];
  const consumoMensual = consumosMensuales.reduce((a, b) => a + b, 0) / consumosMensuales.length;
  const dailyKwh = consumoMensual * 12 / DIAS_ANIO_REF;
  const metodoGeneracion = `Horas-sol fijas (${horasUtiles} h/día, criterio del usuario, no oficial de CFE/PVGIS) × 365 días/año. ` +
    (hayHistorial
      ? `Consumo mensual de referencia: promedio de ${consumosMensuales.length} período(s) de historial = ${consumoMensual.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kWh/mes (una sola cifra para todo el documento).`
      : `Consumo mensual de referencia: único período disponible (${periodoKwh} kWh en ${periodoDias} días, sin historial capturado; no es un promedio de 12 períodos) = ${consumoMensual.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kWh/mes.`);
  // Bug real encontrado probando con un PDF real (2026-11-01): esto decia "(capturados a
  // mano)" siempre que historialManual tuviera datos -- pero historialManual se llena
  // igual tanto si el usuario los tecleo como si el OCR/texto nativo del PDF los escribio
  // solo en las casillas (aplicarGridHistorial, ver formularioRecibo.js). La UNICA forma de
  // saber que de verdad son "a mano" es que el OCR no haya encontrado ningun historial para
  // este recibo en absoluto.
  const historialVieneDelRecibo = !!(leido && leido.historial && leido.historial.length);
  const basisConsumo = (historialUsado && historialUsado.length)
    ? `historial real de ${consumosMensuales.length} período(s)` +
      (historialVieneDelRecibo ? ' (impresos en el recibo)' : ' (capturados a mano)')
    : `extrapolación de un solo período (${periodoDias} días, sin historial capturado)`;
  // Bug real encontrado en la auditoria de 2026-11-01: `historial` (usado en secciones.js
  // para la grafica/tabla de la seccion 5 y la comparacion generacion-vs-historial de la
  // seccion 7) solo se llenaba con `leido.historial` (historial leido por OCR del PDF) --
  // el historial capturado A MANO (historialManual, que SI se usa arriba para dimensionar
  // el sistema cuando esta presente, ver `historialUsado`) nunca se reflejaba aqui.
  // Resultado: para un cliente 100% manual, esas graficas se quedaban vacias/"supuesto"
  // aunque el calculo si uso datos reales. historialParaMostrar refleja la MISMA fuente
  // que realmente se uso para dimensionar, para que lo que se grafica nunca contradiga lo
  // que se calculo. Los periodos manuales no tienen mes/año real (el formulario solo pide
  // "P1..P12" genericos) -- se etiquetan como "P1", "P2"... en vez de inventar un mes.
  const historialParaMostrarCrudo = (historialManual && historialManual.length)
    ? historialManual.map((kwh, i) => ({ mes: `P${i + 1}`, anio: '', kwh }))
    : (leido ? leido.historial : null);
  // Mismo reemplazo del ultimo periodo que arriba (historialUsado), para que la grafica y
  // la tabla de la seccion 5/7 muestren el MISMO numero que realmente se promedio -- nunca
  // el valor viejo que haya quedado en la casilla si se corrigio "kWh del período" aparte.
  //
  // Bug real encontrado 2026-11-24 (prompt consolidado PDBT v2, verificando la nueva fila
  // "Consumo del último bimestre" de la sección 2): este reemplazo seguía siendo
  // INCONDICIONAL, a diferencia de historialUsado (arriba), que desde el cambio 2 de ese
  // mismo prompt solo reemplaza cuando el último renglón SÍ es el período actual. En un
  // historial "por rango" (Paseo Bravo/COBAEP) el último renglón es el período COMPLETO
  // ANTERIOR, no el actual -- se seguía pisando con periodoKwh aquí, aunque el cálculo
  // real (historialUsado) ya no lo hiciera desde ese fix. Resultado: la tabla/gráfica de
  // la sección 5/7 podía mostrar un período distinto al que de verdad se promedió,
  // contradiciendo el propio propósito de esta variable (ver comentario arriba). Mismo
  // criterio exacto que debeReemplazarUltimoDeHistorial, para que nunca se desincronicen.
  const historialParaMostrar = (historialParaMostrarCrudo && historialParaMostrarCrudo.length)
    ? (debeReemplazarUltimoDeHistorial
      ? historialParaMostrarCrudo.map((h, i) => i === historialParaMostrarCrudo.length - 1 ? { ...h, kwh: periodoKwh } : h)
      : historialParaMostrarCrudo)
    : historialParaMostrarCrudo;
  // 2026-10-29): dimensionarHorasSol() SI calcula genMensual (produccion mensual real
  // del sistema), pero aqui nunca se usaba -- monthlyE se llenaba con genAnual/kwp
  // (kWh por kWp AL AÑO), no genMensual/kwp (kWh por kWp AL MES). flujoMensualAnual()
  // multiplica monthlyE[i] * kwp para obtener la "produccion" de CADA mes -- con el
  // bug, cada uno de los 12 meses recibia la produccion ANUAL completa (12x inflada),
  // garantizando que el sistema pareciera cubrir el 100% del consumo de CUALQUIER mes
  // sin importar que tan grande fuera ese consumo. Esto afectaba generacionKwh (tabla/
  // grafica de la seccion 7), y tambien ahorroAnual/pctAhorro/payback/VAN/TIR (todos
  // derivados de sumar rows, que a su vez dependia de esa produccion mensual inflada).
  // Calibracion de la tarifa de PROYECCION contra bimestres YA PAGADOS, cuando el
  // periodo que se esta leyendo es un atipico de consumo -- hallazgo real 2026-12-17
  // (Paseo Bravo, PDBT): el periodo facturado trajo solo 3,306 kWh contra un promedio
  // de ~5,635 kWh/bimestre en su propio historial. meta.energyRate (cargos reducibles
  // de ESE periodo / kWh de ESE periodo) sale entonces ~47% mas alta que lo que el
  // mismo historial implica -- y esa tarifa inflada se aplicaba sobre el consumo
  // PROMEDIO (mas alto) para proyectar el año, dando un "pago anual sin paneles" muy
  // por encima de lo que el cliente paga de verdad (confirmado sumando los 6 bimestres
  // reales mas recientes de su propio recibo: $145,504.00/año contra los >$218,000 que
  // salia antes de este fix). SOLO se activa cuando hay al menos 3 periodos de
  // historial con su monto real capturado (leerHistorialConsumoPorRango, recibo.js) Y
  // el periodo actual se desvia >33% del promedio de consumo del historial -- un
  // historial normal, sin ese desvio, nunca toca esto. La tarifa de ESTE periodo
  // (pagoRecurrentePeriodo/piso, lo que el cliente YA pago) nunca se toca -- solo la
  // version usada para `rows`/`rowsV` (la proyeccion a futuro) cambia, via una copia
  // calibrada de `cargos` que reproduce, con algebra simple y sin inventar ningun
  // numero, el monto PROMEDIO real ya facturado para un bimestre de consumo tipico.
  let invoiceProyeccion = invoice;
  let calibracionProyeccion = null;
  if (!esDomestica && leido && Array.isArray(leido.historial) && hayHistorial) {
    const historialConMonto = leido.historial.filter(h => Number.isFinite(h.monto) && h.monto > 0);
    const kwhPromedioBimestral = consumoMensual * mesesPeriodo;
    const desviacion = kwhPromedioBimestral > 0 ? periodoKwh / kwhPromedioBimestral : 1;
    if (historialConMonto.length >= 3 && (desviacion < 0.67 || desviacion > 1.5)) {
      const promedioHistoricoMonto = R(historialConMonto.reduce((s, h) => s + h.monto, 0) / historialConMonto.length);
      // Mismo despeje que construirInvoice()/invoice(), de atras para adelante: de un
      // TOTAL real conocido (el promedio ya pagado) a la tarifa $/kWh que lo produce,
      // manteniendo iguales el resto de los parametros reales de ESTE recibo (DAP, %
      // de baja tension, bonificacion/recargo por factor de potencia, IVA) -- son
      // estructurales, no cambian por el nivel de consumo de un bimestre en particular.
      const ivaPctUsado = 0.16;
      const preCalibrado = (promedioHistoricoMonto - dap) / (1 + ivaPctUsado);
      const baseCalibrado = preCalibrado / ((1 + (btPct || 0)) * (1 - (fpBonusPct || 0) + (recargoFpPct || 0)));
      const rateCalibrado = (baseCalibrado - meta.noReducible) / kwhPromedioBimestral;
      // Solo se usa si sale un numero valido Y mas bajo que la tarifa del periodo leido
      // -- este fix corrige especificamente el caso "periodo con consumo anormalmente
      // BAJO infla la tarifa", nunca el caso contrario (eso seria una situacion
      // distinta, no confirmada todavia con ningun caso real).
      if (Number.isFinite(rateCalibrado) && rateCalibrado > 0 && rateCalibrado < meta.energyRate) {
        const factor = rateCalibrado / meta.energyRate;
        const cargosCalibrados = { ...cargos };
        for (const k of meta.reducibles) if (k in cargosCalibrados) cargosCalibrados[k] = R(cargosCalibrados[k] * factor);
        const construidoCalibrado = construirInvoice(tarifa, periodoDias, periodoKwh, cargosCalibrados, rateKw, dap, btPct, fpBonusPct, recargoFpPct || 0);
        invoiceProyeccion = construidoCalibrado.invoice;
        calibracionProyeccion = {
          activa: true,
          periodosUsados: historialConMonto.length,
          promedioHistoricoMonto,
          tasaOriginal: meta.energyRate,
          tasaCalibrada: rateCalibrado,
          periodoKwh, kwhPromedioBimestral,
        };
      }
    }
  }

  const { n, kwp, genAnual, genMensual } = dimensionarHorasSol(consumoMensual, moduloWp, cobertura, horasUtiles);
  const monthlyE = Array(12).fill(genMensual / kwp);

  const pres = presupuestar(n, kwp, moduloWp, costos);
  // Tabla mensual (auditoria ID 22, 2026-12): una sola tarifa variable derivada del recibo
  // (meta.energyRate = componentes variables / kWh del periodo) aplicada a todos los meses;
  // parte fija (Suministro + Distribucion + Capacidad) y DAP constantes por mes
  // (diasMesEquivalente = periodoDias / meses del periodo); piso de pago aplicado a cada mes
  // con paneles; sin reserva extra (la generacion ya es la produccion util declarada) y sin
  // cargo/bonificacion por factor de potencia (mismo tratamiento que el piso).
  const opcionesFlujo = { diasMesEquivalente: periodoDias / mesesPeriodo };
  const rows = flujoMensualAnual(invoiceProyeccion, dailyKwh, monthlyE, kwp, 1, 0, 0.005, null, ANIO_NO_BISIESTO, opcionesFlujo);
  // Presentacion en bimestres (2026-11-22, "Presentacion en bimestres para recibos
  // bimestrales"; 2026-11-24 v2, "PDBT: deteccion POR TARIFA"): para el resto de
  // tarifas sigue detectado por el DATO (periodoDias de ESTE recibo), nunca por el
  // nombre de la tarifa -- un recibo bimestral trae 58-62 dias, uno mensual 28-31 (ver
  // el mismo criterio ya usado en resultado.js para diasPorPeriodoHistorial, hallazgo
  // 2026-11-18: PDBT no siempre es bimestral, varia por cliente). Pero en PDBT
  // especificamente, Isaac decidio (2026-11-24) que la presentacion SIEMPRE es
  // bimestral, sin importar los dias del recibo -- un PDBT de 32 dias (recibo mensual,
  // ej. Tenencia de la Tierra) debe salir igual de bimestral que uno de 62, para que
  // los estudios de la misma tarifa no salgan con presentaciones distintas. 01, DAC,
  // GDMTH, GDMTO y GDBT conservan exactamente la deteccion por dias, sin cambio.
  // `rowsPresentacion` es la MISMA informacion de `rows`, solo agregada en 6 renglones
  // cuando aplica -- nunca recalculada -- para que la tabla de proyeccion y el
  // comparativo consumo/generacion sigan al recibo sin tocar ningun calculo real.
  const esBimestral = tarifa === 'PDBT' ? true : periodoDias >= 45;
  const rowsPresentacion = esBimestral ? agruparBimestral(rows) : rows;
  const annualbefore = Math.round(rows.reduce((s, x) => s + x.pagoSinSolarMxn, 0) * 100) / 100;
  const annualafter = Math.round(rows.reduce((s, x) => s + x.pagoConSolarEstimadoMxn, 0) * 100) / 100;
  const ahorroAnual = Math.round((annualbefore - annualafter) * 100) / 100;
  const pctAhorro = annualbefore ? ahorroAnual / annualbefore : 0;
  const costoInv = costoInversor(pres.materiales);
  const flujo25 = flujo25Anios(pres.inversion, ahorroAnual, 0.10, 25, (escalamientoPct || 0) / 100, 0.01, 0.03, 0.005, costoInv);
  const om1 = pres.inversion * 0.01;
  // Payback con ahorro NETO (bruto - mantenimiento anual), auditoria ID 22 (2026-12):
  // antes dividia entre el ahorro bruto y salia optimista (6.5 vs 6.9 años).
  const ahorroNetoAnual = ahorroAnual - om1;
  const payback = ahorroNetoAnual > 0 ? pres.inversion / ahorroNetoAnual : null;
  const paybackBruto = ahorroAnual > 0 ? pres.inversion / ahorroAnual : null;
  // Antes: consumoMensual * 12 -- consumoMensual esta normalizado con DIAS_MES_REF=30.5
  // (30.5*12 = 366 dias exactos), mientras que `rows` (de donde salen annualbefore/
  // annualafter de arriba) usa los dias REALES del año calendario vigente (365 en años
  // no bisiestos). Las dos cifras se mostraban juntas en el mismo documento
  // (Consumo anual de referencia vs. suma de la columna "Consumo extrapolado" de la
  // tabla mensual) y no coincidian entre si (~0.27% de diferencia) -- auditoria
  // 2026-11-06, hallazgo 9. Ahora "Consumo anual de referencia" usa la MISMA base de
  // dias reales que ya usa el resto del documento, una sola fuente de verdad.
  const annualKwh = Math.round(rows.reduce((s, x) => s + x.consumoExtrapoladoKwh, 0) * 100) / 100;

  // Escenario alterno: cuantos paneles sugiere la verificacion en sitio que hizo el
  // gobierno (dato manual, inmueble.panelesVerificacion) -- se recalcula TODO con el
  // mismo motor/recibo/costos que el escenario principal, solo cambiando n/kwp, para
  // que la comparacion sea realmente apples-to-apples (misma metodologia, no un
  // modelo aparte). Idea tomada de la carpeta "mario" (tarjetas Opcion A/B/C con
  // inversion/paneles/ahorro/payback/% ahorro por escenario), pedido explicito del
  // usuario -- antes esto no se calculaba, solo se mostraba el conteo de paneles.
  let escenarioVerificado = null;
  const nVerificado = inmueble && inmueble.panelesVerificacion ? Math.round(Number(inmueble.panelesVerificacion)) : 0;
  if (nVerificado > 0) {
    const kwpVerificado = R(nVerificado * moduloWp / 1000);
    const presV = presupuestar(nVerificado, kwpVerificado, moduloWp, costos);
    const rowsV = flujoMensualAnual(invoiceProyeccion, dailyKwh, monthlyE, kwpVerificado, 1, 0, 0.005, null, ANIO_NO_BISIESTO, opcionesFlujo);
    const annualafterV = Math.round(rowsV.reduce((s, x) => s + x.pagoConSolarEstimadoMxn, 0) * 100) / 100;
    const ahorroAnualV = Math.round((annualbefore - annualafterV) * 100) / 100;
    const pctAhorroV = annualbefore ? ahorroAnualV / annualbefore : 0;
    const costoInvV = costoInversor(presV.materiales);
    const flujo25V = flujo25Anios(presV.inversion, ahorroAnualV, 0.10, 25, (escalamientoPct || 0) / 100, 0.01, 0.03, 0.005, costoInvV);
    const ahorroNetoV = ahorroAnualV - presV.inversion * 0.01;
    const paybackV = ahorroNetoV > 0 ? presV.inversion / ahorroNetoV : null;
    escenarioVerificado = {
      n: nVerificado, kwp: kwpVerificado, investment: presV.inversion,
      ahorroAnual: ahorroAnualV, om1: presV.inversion * 0.01, pctAhorro: pctAhorroV,
      payback: paybackV, van: flujo25V.van, tir: flujo25V.tir,
      recuperacionAcumulada: flujo25V.recuperacionAcumulada,
      // diferenciaAhorro: calculada con los dos montos YA REDONDEADOS a centavos (no
      // con la resta de los valores crudos) -- Parte 4 del encargo "Arreglar la
      // conclusión vieja..." (2026-11-20): si ambos escenarios redondean al MISMO
      // centavo, la diferencia debe salir exactamente $0.00, nunca una fracción de
      // centavo residual por el orden de las operaciones de punto flotante.
      diferenciaPaneles: nVerificado - n, diferenciaAhorro: diferenciaRedondeada(ahorroAnualV, ahorroAnual, 2),
    };
  }

  // Deduccion fiscal ISR (Art. 34 fraccion XIII LISR) -- opcional, solo clientes
  // privados/comerciales que pagan ISR (gobierno NO). No afecta el ahorro de factura,
  // solo la inversion neta efectiva y el flujo/payback a 25 anios.
  let ahorroFiscalIsr = 0, inversionNetaIsr = pres.inversion, vanNetoIsr = null, tirNetoIsr = null, paybackNetoIsr = null;
  if (aplicaIsr) {
    ahorroFiscalIsr = R(pres.ventaSinIva * (tasaIsrPct / 100));
    inversionNetaIsr = R(pres.inversion - ahorroFiscalIsr);
    // omBaseInvestment = pres.inversion (la inversion REAL, no la neta de ISR): el
    // mantenimiento fisico del sistema (limpieza, revision) no depende de cuanto ISR se
    // ahorro -- antes se calculaba sobre `inversionNetaIsr`, subestimandolo solo por el
    // beneficio fiscal (auditoria 2026-11-06, hallazgo 4).
    const flujo25Isr = flujo25Anios(inversionNetaIsr, ahorroAnual, 0.10, 25, (escalamientoPct || 0) / 100, 0.01, 0.03, 0.005, costoInv, 13, pres.inversion);
    vanNetoIsr = flujo25Isr.van; tirNetoIsr = flujo25Isr.tir;
    paybackNetoIsr = ahorroNetoAnual > 0 ? inversionNetaIsr / ahorroNetoAnual : null;
  }

  // Datos del recibo para mostrar (auditoria ID 22, punto 9): lo capturado a mano en el
  // formulario tiene prioridad sobre lo leido del PDF; lo que falta queda en null y el
  // documento dice "no capturado" en vez de inventar un valor.
  const rd = reciboDatosManual || {};
  const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Number(v);
  const reciboDatos = {
    periodo: (rd.periodoTexto && String(rd.periodoTexto).trim()) || (leido && leido.periodo_label) || null,
    demandaContratadaKw: num(rd.demandaContratadaKw) ?? (leido ? num(leido.demanda_contratada_kw) : null),
    demandaMedidaKw: num(rd.demandaMedidaKw) ?? (leido ? num(leido.demanda_medida_kw) : null),
    kvarh: num(rd.kvarh) ?? (leido ? num(leido.kvarh) : null),
    factorPotenciaPct: num(rd.factorPotenciaPct) ?? (leido ? num(leido.factor_potencia_pct) : null),
  };
  // Facturacion del periodo = subtotal (todos los cargos: componentes + 2 % BT +/- factor de
  // potencia) + IVA, SIN DAP. Fuente unica para portada, seccion 2 y seccion 3.
  const facturacionPeriodo = R(facturaDetalle.subtotal + facturaDetalle.iva);
  // Arrastre (adeudo anterior - pago anterior): NO es pago recurrente; se muestra aparte.
  const adeudoAnt = leido ? num(leido.adeudo_anterior) : null;
  const pagoAnt = leido ? num(leido.pago_anterior) : null;
  const arrastre = (adeudoAnt != null && adeudoAnt > 0) ? R(adeudoAnt - (pagoAnt || 0)) : null;

  const r = {
    facturacionPeriodo, reciboDatos, arrastre, hayHistorial, historialDelRecibo: historialVieneDelRecibo, mesesPorPeriodo: mesesPeriodo,
    calibracionProyeccion,
    consumoMensualKwh: consumoMensual,
    tarifaVariableKwh: esDomestica ? null : meta.energyRate,
    parteFijaMensual: esDomestica ? null : R(meta.monthlyFixed * (periodoDias / mesesPeriodo)),
    pisoMensual: rows.length ? rows[0].pisoMesMxn : null,
    titular: titular || 'Cliente', tituloRecibo: leido ? leido.titular : null, domicilio,
    noServicio, tarifa, fechaEstudio: fechaEstudioEs(fechaBase),
    periodoDias, periodoKwh, dap: esDomestica ? (dapDomestica || 0) : dap, cargos: cargosFinal, meta,
    btPct: btPct || 0, fpBonusPct: fpBonusPct || 0, recargoFpPct: recargoFpPct || 0, esDomestica: !!esDomestica,
    escalones: esDomestica ? escalones : null, cargoFijoDomestica: esDomestica ? (cargoFijoDomestica || 0) : null,
    demandaContratadaKw: reciboDatos.demandaContratadaKw,
    pagoRecurrentePeriodo, pisoPeriodo: piso, ahorroMaxPeriodo: ahorroMax, pctMaxPeriodo: pctMax, facturaDetalle,
    n, kwp, moduloWp, cobertura, horasUtiles, gen: genAnual, annualKwh, metodoGeneracion,
    investment: pres.inversion, ventaSinIva: pres.ventaSinIva, iva: pres.iva, acKw: pres.acKw,
    payback, paybackBruto, ahorroNetoAnual, ahorroAnual, pctAhorro, om1, annualbefore, annualafter,
    van: flujo25.van, tir: flujo25.tir, recuperacionAcumulada: flujo25.recuperacionAcumulada,
    flujo25Rows: flujo25.flujo, escalamientoTarifaPct: escalamientoPct,
    materiales: pres.materiales, rows, rowsPresentacion, esBimestral,
    historial: historialParaMostrar, basisConsumo, consumosMensualesUsados: consumosMensuales,
    inmueble: inmueble || null, escenarioVerificado,
    aplicaIsr: !!aplicaIsr, tasaIsrPct: tasaIsrPct || 0, ahorroFiscalIsr, inversionNetaIsr,
    vanNetoIsr, tirNetoIsr, paybackNetoIsr,
  };
  r.notas = generarNotas(leido || null, r, esDomestica);
  if (aplicaIsr) {
    const paybackTxt = paybackNetoIsr ? `${paybackNetoIsr.toFixed(2)} años` : 'no calculable';
    // Texto corregido (auditoria 2026-11-06, hallazgo 4): "100% inmediata" se presta a
    // leerse como "efectivo en el momento de la compra". El Art. 34 fraccion XIII LISR
    // SI permite deducir el 100% en el ejercicio de la erogacion, pero el beneficio real
    // (menor ISR a pagar) se recibe de forma escalonada durante ese ejercicio fiscal --
    // en los pagos provisionales o hasta la declaracion anual, no el dia de la compra --
    // y solo si el cliente causa suficiente ISR contra el cual aplicarlo. Este calculo
    // SI modela el beneficio como si llegara junto con la inversion (año 0), por
    // simplicidad -- se advierte aqui en vez de dejarlo implicito.
    r.notas.push(
      `Se estimó una deducción fiscal del 100% del costo antes de IVA en el ejercicio de la compra (Art. 34 fracción XIII LISR), ` +
      `por $${ahorroFiscalIsr.toLocaleString('en-US', { minimumFractionDigits: 2 })} ` +
      `(${tasaIsrPct.toFixed(0)}% de ISR sobre $${pres.ventaSinIva.toLocaleString('en-US', { minimumFractionDigits: 2 })}). ` +
      `Este cálculo trata ese beneficio como si se recibiera al mismo tiempo que la inversión (reduciendo la inversión neta efectiva a ` +
      `$${inversionNetaIsr.toLocaleString('en-US', { minimumFractionDigits: 2 })} y el payback simple a ${paybackTxt}) -- en la realidad, el beneficio ` +
      'se recibe de forma escalonada durante el ejercicio fiscal (pagos provisionales o declaración anual), no el día de la compra, y solo aplica si el ' +
      'cliente causa suficiente ISR. Además requiere que el equipo permanezca en operación al menos 5 años (Art. 35 LISR) o se debe pagar la diferencia. ' +
      'Es una estimación general, no asesoría fiscal -- confirmar con el contador o fiscalista del cliente antes de prometerlo en una oferta firme.'
    );
  }
  return r;
}
