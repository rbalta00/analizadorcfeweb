// Las 21 secciones interactivas de la cotizacion, mismo orden y mismo contenido real
// que las 21 paginas de app/propuesta.py (puerto fiel del texto/tablas, no generico) --
// aqui en HTML navegable en vez de PDF estatico. Cada seccion pertenece a un bloque de
// bloques.js (para el boton de apagado) y recibe el mismo objeto `r` que arma
// construirResultado() en app.js.
import { M, PCT, listaConceptos, agruparPresupuesto, FACTOR_CO2_KG_KWH, CO2_KG_POR_ARBOL_ANIO, EXPLICACION_TARIFA, cadenciaPeriodo, filasCriteriosModelo, corregirErratas, diferenciaRedondeada } from './util.js';
import { barraHorizontal, barraAgrupada, gauge, curvaFlujo } from './charts.js';
import { bloqueDeSeccion, seccionesDelBloque } from './bloques.js';
import { COMERCIAL } from './comercial.js';
import { REQUISITOS_PRESUPUESTO_REAL } from './notas.js';
import { leerPlantillaTarifa } from './textosGlobales.js';
import { textoTieneCifraOConclusionSinToken } from './clientes.js';
import { beneficioCosto, R } from './motor.js';
import { razonCargosPuedenDisminuir, aclaracionPalabrasSimplesPdbt } from './tarifaDoctrina.js';

// Razon real por la que un concepto NO reducible no baja con paneles solares -- NO es la
// misma razon para todos. 'suministro' es un cargo fijo por tener contrato (no depende de
// nada). 'distribucion'/'capacidad' se facturan por kW de demanda contratada (no por
// consumo). 'energia_punta' (solo GDMTH) SI depende del consumo -- se factura por kWh --
// pero el sol no genera en ese horario, asi que no se puede compensar con paneles; antes
// esta funcion no existia y las 3 razones se mezclaban en un solo texto generico que era
// literalmente falso para energia_punta (reportado por el usuario, 2026-11-01).
function razonNoReducible(concepto) {
  if (concepto === 'suministro') {
    return 'Cargo fijo de servicio -- se paga por tener contrato con CFE, sin importar cuánta energía se compre ese mes.';
  }
  if (concepto === 'distribucion' || concepto === 'capacidad') {
    return 'Se factura por $/kW de demanda contratada, no por kWh consumidos -- no baja aunque la energía neta llegue a cero.';
  }
  if (concepto === 'energia_punta') {
    return 'Sí depende del consumo (se factura por kWh, igual que Energía Base/Intermedia), pero el sol ya no genera en ese horario (tarde/noche) -- no hay energía propia con qué compensarlo.';
  }
  if (concepto === 'cargoFijo') {
    return 'Cargo fijo de CFE capturado para este recibo -- se prorratea por días, igual que el DAP, sin importar cuánta energía neta se consuma, así que no baja aunque los paneles cubran el 100% del consumo.';
  }
  return 'No se identificó como un concepto que la energía solar pueda sustituir en este período.';
}

// Simetrico a razonNoReducible, pero para el lado "SI baja" -- cada concepto reducible
// se abate por un mecanismo distinto, no todos por la misma razon generica (pedido
// explicito del usuario, 2026-11-01: resaltar que cargos si se pueden abatir en cada
// tarifa y como se abaten con el SFV propuesto). r.meta.tieneDemandaContratada distingue
// el caso PDBT sin demanda (donde Distribucion/Capacidad SI son reducibles).
function razonSiReducible(concepto, r) {
  if (concepto === 'energia' || concepto === 'energia_base') {
    return 'Se factura por kWh consumidos de la red -- cada kWh que los paneles generan y se usa en el inmueble (o se ' +
      'inyecta y se acredita por medición neta) sustituye un kWh que ya no se le compra a CFE a esta tarifa, 1 a 1.';
  }
  if (concepto === 'energia_intermedia') {
    return 'Se factura por kWh consumidos en horario intermedio -- el sol sí genera en ese horario, así que la ' +
      'energía solar sustituye esos kWh comprados a CFE 1 a 1, igual que la Energía Base.';
  }
  if (concepto === 'transmision' || concepto === 'cenace' || concepto === 'scnmem') {
    return 'Cargo por $/kWh que viaja pegado a Energía (no es un monto fijo aparte) -- se cobra sobre los mismos ' +
      'kWh comprados a CFE, así que baja automáticamente en la misma proporción que Energía cuando el SFV ' +
      'sustituye esos kWh, sin ningún mecanismo adicional.';
  }
  if (concepto === 'distribucion' || concepto === 'capacidad') {
    // Solo llega aqui cuando !tieneDemandaContratada (tarifa sin demanda, columna "$/kW"
    // en $0.00) -- si hubiera demanda contratada, estos dos conceptos estarian en
    // noReducibles, no aqui. A PROPOSITO este texto nunca menciona "demanda contratada"
    // ni el nombre de otra tarifa (GDMTO/GDMTH) -- ese fue exactamente el defecto real
    // reportado en la Cotizacion 40 (COBAEB Plantel 26, PDBT): el documento de un recibo
    // SIN demanda terminaba citando la doctrina de GDMTO como contraste.
    return 'En este recibo específico, la columna "$/kW" de Distribución y Capacidad aparece en $0.00 -- se ' +
      'facturan por kWh igual que Energía, así que sí bajan con el sistema solar propuesto.';
  }
  return 'Se factura por kWh consumidos -- la energía solar sustituye kWh comprados a CFE a esta tarifa, 1 a 1.';
}

// Fraccion REALISTA de la energia facturada por kWh que el sistema PROPUESTO (no uno
// ilimitado) alcanza a sustituir -- reusa la misma generacion/consumo promedio mensual
// ya mostrados en la seccion 7 (r.gen/12 vs r.annualKwh/12, la proporcion es la misma
// sin importar entre 12 o 1), asi no se inventa un numero nuevo. Pedido explicito del
// usuario, 2026-11-01: "cuanto de ahorro se puede aplicar a cada dato" -- no solo decir
// SI/NO baja, sino cuanto en pesos/% le toca a CADA concepto reducible.
function coberturaRealizadaPct(r) {
  if (!r.annualKwh) return 0;
  return Math.min(1, r.gen / r.annualKwh);
}

// Renglon de ahorro por concepto: cuanto de ESE cargo especifico bajaria con el sistema
// PROPUESTO (realista, limitado por cuantos paneles se van a instalar) y cuanto bajaria
// en el escenario de ahorro MAXIMO (paneles ilimitados, el mismo piso ya usado en el
// resto de la seccion). Los conceptos NO reducibles (incluye energia_punta, que nunca
// baja aunque SI dependa del consumo -- ver razonNoReducible) se quedan en $0/0% en
// ambas columnas, con paneles o sin ellos.
function filaAhorroConcepto(reducible, monto, r) {
  if (!reducible) return [M(0) + ' (0%)', M(0) + ' (0%)'];
  const cobertura = coberturaRealizadaPct(r);
  const real = `${M(monto * cobertura)} (${PCT(cobertura)})`;
  // Cuando el sistema propuesto ya cubre el 100% del consumo, "con el sistema propuesto"
  // y "ahorro maximo" salen con el MISMO numero -- mostrarlo dos veces sin explicar por que
  // se veia como un dato repetido/sin sentido (reportado por el usuario, 2026-11-01).
  // Ahora se dice explicitamente por que son iguales, en vez de solo repetir la cifra.
  const maximo = cobertura >= 1
    ? 'Igual que a la izquierda -- el sistema propuesto ya cubre el 100% del consumo, no queda margen para más ahorro en este concepto'
    : `${M(monto)} (100%)`;
  return [real, maximo];
}

// Mapa "que dato alimenta que calculo", adaptado a la tarifa actual -- pedido explicito
// del usuario, 2026-11-01: "explica bien... de donde salen [los datos] y que se entienda
// dependiendo de cada servicio o tarifa". Antes esto solo vivia como tooltips 📐 en el
// formulario de captura (index.html); aqui se repite dentro de la propia cotizacion,
// adaptando el texto segun si la tarifa es domestica, GDMTH (franjas horarias), o tiene
// demanda contratada -- mismas referencias cruzadas (refSeccion) que el resto de la app.
function mapaCamposCalculo(r) {
  const esGdmth = r.tarifa === 'GDMTH';
  const filas = [
    ['Tarifa CFE', `Decide toda la fórmula de facturación que se usa en el resto del estudio (ver sección ${refSeccion(3, r)})`, r.tarifa],
    ['Días y kWh del período facturado', `Base del consumo mensual cuando no hay historial, y siempre la base del pago real de este período (ver sección ${refSeccion(5, r)})`, `${r.periodoKwh.toLocaleString('en-US')} kWh en ${r.periodoDias} días`],
    ['Historial de consumo (P1-P12)', `Se promedia con el período actual para el consumo anual que dimensiona el sistema (ver sección ${refSeccion(5, r)})`, r.historial && r.historial.length ? `${r.historial.length} período(s) capturados` : 'Sin capturar -- se usa solo el período facturado'],
  ];
  if (r.esDomestica) {
    filas.push(['Escalones (Básico/Intermedio/Excedente)', `Arman el cargo de energía por tramos de esta tarifa volumétrica, sin cargo de demanda (ver sección ${refSeccion(3, r)})`, `${(r.escalones || []).length} tramo(s) capturados`]);
  } else {
    filas.push(['Desglose de cargos del recibo', esGdmth
      ? `Esta tarifa factura la Energía en 3 franjas (Base/Intermedia/Punta) con su propio precio cada una -- clasifica qué baja con los paneles y qué no (ver sección ${refSeccion(4, r)})`
      : `Un solo renglón de Energía -- clasifica qué conceptos bajan con los paneles y cuáles no (ver sección ${refSeccion(4, r)})`,
      `${Object.keys(r.cargos).length} conceptos capturados`]);
    filas.push(['Columna "$/kW" (Distribución/Capacidad)', 'Decide si esos dos cargos se facturan por potencia (no bajan con los paneles) o por consumo (sí bajan)', r.meta.tieneDemandaContratada ? 'Por potencia -- no bajan' : 'Por consumo -- sí bajan']);
    filas.push(['2% de baja tensión / bonificación por factor de potencia', 'Ajustan el cargo base de este período antes de IVA y DAP', r.btPct || r.fpBonusPct ? `BT ${PCT(r.btPct || 0)} / bonificación ${PCT(r.fpBonusPct || 0)}` : 'No capturados en este recibo']);
  }
  filas.push(['DAP (alumbrado público)', 'Se suma al pago de cada período; nunca baja con los paneles -- lo cobra el municipio, no CFE', M(r.dap || 0) + '/período']);
  filas.push(['Potencia del módulo, cobertura objetivo y horas-sol', `Fórmula completa del número de paneles: (consumo mensual × cobertura) ÷ generación de 1 panel (ver sección ${refSeccion(6, r)})`, `${r.moduloWp} W, cobertura ${r.cobertura}, ${r.horasUtiles} h-sol/día`]);
  filas.push(['Escala de costos (residencial/comercial)', `Decide la lista de precios con la que se presupuesta la inversión (ver sección ${refSeccion(11, r)})`, `Inversión resultante: ${M(r.investment)}`]);
  filas.push(['Incremento anual estimado de la tarifa CFE', `Solo afecta el flujo a 25 años, no el año 1 (ver sección ${refSeccion(13, r)}/${refSeccion(14, r)})`, `${(r.escalamientoTarifaPct || 0).toFixed(1)}% anual`]);
  if (r.aplicaIsr) {
    filas.push(['Aplica deducción ISR / tasa de ISR', `Solo la deducción fiscal -- no cambia el ahorro de factura (ver sección ${refSeccion(13, r)})`, `${r.tasaIsrPct.toFixed(0)}% de ISR`]);
  }
  if (r.escenarioVerificado) {
    filas.push(['Paneles que sugiere la verificación en campo', `Dispara un segundo escenario completo con ese número de paneles, aparte del calculado por consumo (ver sección ${refSeccion(19, r)}/${refSeccion(20, r)})`, `${r.escenarioVerificado.n} paneles`]);
  }
  return filas;
}

// `content` acepta un string (innerHTML, comportamiento de siempre) o un Node ya
// armado (ej. textoChico(), para insertar un chip editable dentro de otro elemento
// sin pasar por .append() aparte). Mismo criterio que el() en charts.js.
function el(tag, cls, content) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (content != null) {
    if (content instanceof Node) e.append(content);
    else e.innerHTML = content;
  }
  return e;
}

// ---------------------------------------------------------------------------
// Texto editable: los parrafos (p) y avisos (avisoCream) de cada seccion se pueden
// editar directo en pantalla (clic, escribir, clic afuera para guardar). El id de
// cada parrafo se genera solo, por orden de aparicion dentro de la seccion
// (sNN-tK) -- no requiere tocar cada llamada en s01..s21. `renderSeccion()` fija el
// numero de seccion/los overrides/el callback de guardado antes de llamar a la
// funcion sNN correspondiente.
// OJO: esta edicion solo aplica a la vista en pantalla. El PDF (propuesta.js) arma
// los mismos parrafos con llamadas propias (bodyX/notice), en un orden que no
// siempre coincide 1:1 con el de aqui -- conectar el PDF es un paso aparte, no
// hecho todavia (ver ESTADO.md).
let _seccionActual = 0;
let _contadorTexto = 0;
let _contadorTarjeta = 0;
let _overridesActuales = {};
let _onEditarTextoActual = () => {};
let _calculosActivosActual = [];
let _onToggleCalculoActual = () => {};
let _plantillaTarifaActual = {};
let _ocultosActuales = {};
let _onOcultarTextoActual = () => {};
let _graficosExcluidosActual = [];
let _onToggleGraficoActual = () => {};
let _columnasOcultasActual = {};
let _filasOcultasActual = {};
let _onToggleColumnaActual = () => {};
let _onToggleFilaActual = () => {};
// BUG REAL encontrado 2026-11-11: una cotizacion "bloqueada" (congelada como definitiva,
// ver clonarProyectoCongelado en clientes.js) seguia dejando CLIC Y ESCRIBIR en
// cualquier texto/celda -- guardarProyecto() ya rechazaba el guardado en silencio
// (console.warn, sin nada visible), asi que el usuario veia su edicion aceptada en
// pantalla pero se perdia sola en el siguiente render/recarga, sin ningun aviso de por
// que. El banner "🔒 Esta es la version DEFINITIVA..." ya existia pero era solo
// informativo -- no impedia editar, solo avisaba. Ahora los campos mismos se vuelven de
// solo lectura cuando el proyecto esta bloqueado, para que sea imposible escribir algo
// que de todas formas nunca se iba a guardar.
let _bloqueadaActual = false;
let _rActual = null;

// ---------------------------------------------------------------------------
// Campos dinamicos: tokens {{campo}} dentro de un texto editado, que se resuelven con
// los datos del proyecto ACTUAL cada vez que se renderiza -- pedido explicito del
// usuario, 2026-11-12: "esos numeros son del machote que se ocupo" + "conserva la frase
// ... y rellena ambos campos con los resultados del nuevo RPU". Antes de esto,
// aplicarMachoteAProyecto() (clientes.js) solo podia EXCLUIR un parrafo con un numero
// pegado (PATRON_POSIBLE_NUMERO_CALCULADO) -- ahora, si el usuario escribe un token en
// vez del numero crudo, el parrafo SI se conserva y el numero se recalcula solo para
// cada cliente/machote nuevo (un texto con tokens nunca matchea ese patron de numero
// crudo, asi que aplicarMachoteAProyecto ya lo copia tal cual sin ningun cambio ahi).
const CAMPOS_DINAMICOS = {
  facturacionAnualSinSolar: (r) => M(r.annualbefore),
  facturacionAnualConSolar: (r) => M(r.annualafter),
  inversion: (r) => M(r.investment),
  ahorroAnual: (r) => M(r.ahorroAnual),
  pctAhorro: (r) => PCT(r.pctAhorro),
  payback: (r) => (r.payback != null ? `${r.payback.toFixed(1)} años` : 'no calculable'),
  paneles: (r) => String(r.n),
  kwp: (r) => r.kwp.toFixed(2),
  domicilio: (r) => r.domicilio || '',
  titular: (r) => r.titular || '',
  noServicio: (r) => r.noServicio || '',
  tarifa: (r) => r.tarifa || '',
};
export function sustituirCamposDinamicos(texto, r) {
  if (!texto || typeof texto !== 'string' || !r || texto.indexOf('{{') === -1) return texto;
  return texto.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, campo) => {
    const fn = CAMPOS_DINAMICOS[campo];
    if (!fn) return match; // token desconocido -- se deja tal cual en vez de borrarlo en silencio
    try { return fn(r); } catch { return match; }
  });
}

// Bug real encontrado en vivo, 2026-11-13 (caso ITS de Acatlán, machote de Casa del Abue
// II): `texto.includes(valorFormateado)` hacia match de SUBCADENA sin respetar limites de
// numero/palabra -- en una direccion con el numero de calle "1559", si el proyecto tenia
// 155 paneles calculados, "155" (String(r.n)) aparecia DENTRO de "1559" y se consideraba
// una coincidencia. Al convertir, el resultado fue literalmente "...{{paneles}}9..." --
// corrompio la direccion, no solo la dejo desactualizada. Fix: apareceComoValorCompleto()
// exige que el caracter inmediatamente antes/despues del match (si existe) NO sea otra
// letra/digito -- "155" ya no hace match dentro de "1559", pero "$341,829.54" (con sus
// propios simbolos/puntuacion) sigue matcheando igual que antes.
function apareceComoValorCompleto(texto, valor) {
  const escapado = valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    const regex = new RegExp(`(?<![\\p{L}\\p{N}])${escapado}(?![\\p{L}\\p{N}])`, 'u');
    return regex.test(texto);
  } catch {
    // Navegador sin soporte de lookbehind/\p{} (muy viejo) -- cae al comportamiento
    // anterior (menos preciso) en vez de tronar la deteccion por completo.
    return texto.includes(valor);
  }
}

// Busca, dentro de un texto recien editado, el valor YA FORMATEADO (ej. "$341,829.54")
// de cualquiera de los campos dinamicos de arriba para el proyecto ACTUAL -- sirve para
// ofrecerle al usuario "¿quieres convertir esto a un campo dinamico?" en vez de que lo
// tenga que escribir a mano siempre. Solo detecta una coincidencia EXACTA de texto
// (misma logica de riesgo que PATRON_POSIBLE_NUMERO_CALCULADO en clientes.js: puede
// haber falsos negativos si el numero no coincide carácter a carácter, nunca un falso
// positivo que reemplace algo que no es ese valor).
export function detectarCamposDinamicosConvertibles(texto, r) {
  if (!texto || typeof texto !== 'string' || !r) return [];
  const hallazgos = [];
  for (const [campo, fn] of Object.entries(CAMPOS_DINAMICOS)) {
    let valorFormateado;
    try { valorFormateado = fn(r); } catch { continue; }
    if (valorFormateado && apareceComoValorCompleto(texto, valorFormateado)) hallazgos.push({ campo, valorFormateado });
  }
  return hallazgos;
}

function siguienteTextoId() {
  return `s${_seccionActual}-t${_contadorTexto++}`;
}

// Prioridad: override de este proyecto/cliente > predeterminado global (guardado por
// Isaac para todas las cotizaciones) > texto fijo en el codigo. Pedido explicito del
// usuario: poder cambiar la redaccion de la app sin pedirmelo por codigo cada vez.
function textoEditable(tag, cls, textoDefecto) {
  return campoEditableConId(tag, cls, textoDefecto, siguienteTextoId());
}

// Titulo de seccion editable -- id FIJO ("sNN-titulo"), a proposito NO usa
// siguienteTextoId() para no correr el contador de los parrafos del cuerpo: si el
// titulo consumiera un indice sNN-t0, todos los overrides de texto YA GUARDADOS por
// clientes existentes (que asumen sNN-t0 es el primer parrafo del cuerpo, no el
// titulo) se desfasarian y aplicarian al parrafo equivocado.
function tituloEditable(numero, textoDefecto) {
  return campoEditableConId('h2', 'titulo-seccion-grande', textoDefecto, `s${numero}-titulo`);
}

// Subtitulos (h3) dentro del cuerpo de una seccion -- pedido explicito del usuario,
// 2026-11-01: "los titulos por ejemplo de 'que se propone' y 'cuanto cuesta y cuanto
// se paga solo' dejame editarlos tambien". MISMO motivo que tituloEditable: id FIJO
// (no siguienteTextoId()) para que insertar este subtitulo no corra el contador y
// desfase los overrides YA guardados de los parrafos que vienen despues en la misma
// seccion. `clave` es un sufijo corto y estable por cada llamada (no el texto en si,
// que puede cambiar) para que el id no cambie si el texto por defecto se reescribe.
function subtitulo(numero, clave, textoDefecto) {
  return campoEditableConId('h3', null, textoDefecto, `s${numero}-sub-${clave}`);
}
function subtituloChico(numero, clave, textoDefecto) {
  return campoEditableConId('h4', null, textoDefecto, `s${numero}-sub-${clave}`);
}

function campoEditableConId(tag, cls, textoDefecto, id) {
  const oculto = !!_ocultosActuales[id];
  const wrap = el('div', 'campo-editable' + (oculto ? ' campo-oculto' : ''));
  // Pedido explicito del usuario, 2026-11-14: "se siguen viendo los elementos apagados
  // que ya no se van a utilizar" -- antes, un parrafo/titulo apagado seguia mostrando su
  // texto completo (solo atenuado con CSS). Ahora, apagado, NO se construye el texto en
  // absoluto -- solo un renglon compacto con el boton para reactivarlo (unica excepcion:
  // cotizacion congelada, donde no hay boton de reactivar porque esta todo bloqueado).
  if (oculto) {
    if (_bloqueadaActual) {
      wrap.append(el('span', 'nota-texto-oculto', '🙈 Texto apagado (cotización congelada -- no se puede reactivar desde aquí)'));
      return wrap;
    }
    const btnMostrar = document.createElement('button');
    btnMostrar.type = 'button';
    btnMostrar.className = 'btn-ocultar-texto';
    btnMostrar.textContent = '👁 Mostrar este texto (apagado)';
    btnMostrar.title = 'Este texto está apagado -- no aparece en la cotización final. Clic para mostrarlo de nuevo.';
    btnMostrar.addEventListener('click', () => _onOcultarTextoActual(id, false));
    wrap.append(btnMostrar);
    return wrap;
  }
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.classList.add('texto-editable');
  e.contentEditable = _bloqueadaActual ? 'false' : 'true';
  if (_bloqueadaActual) e.title = 'Esta estudio está congelada (ya se entregó como definitiva) -- no se puede editar.';
  e.spellcheck = false;
  e.dataset.textoId = id;
  const tieneProyecto = Object.prototype.hasOwnProperty.call(_overridesActuales, id);
  // Prioridad de que texto se usa como "base" cuando ESTE proyecto no tiene su propio
  // override: plantilla revisada de la TARIFA de este proyecto (textosGlobales.js,
  // guardarPlantillaTarifa) > texto fijo en el codigo. Pedido explicito del usuario,
  // 2026-11-05 (fase de plantillas por tarifa): "cotizaciones nuevas de esa misma
  // tarifa arranquen con esa plantilla". El predeterminado GLOBAL (una sola capa para
  // cualquier tarifa) se quito a peticion del usuario, 2026-11-13: "ya no usamos lo de
  // guardar predeterminado global... cuando elijamos un machote ahi va a traer los
  // datos que requerimos" -- el machote (aplicarMachoteAProyecto) y la plantilla por
  // tarifa ya cubren el mismo caso de uso de reutilizar redaccion entre cotizaciones,
  // de forma mas especifica (por tarifa, o por cotizacion elegida a mano) que un unico
  // default ciego para TODAS las tarifas -- que ademas fue la causa de un bug real
  // encontrado el mismo dia (una direccion de un inmueble quedo guardada como
  // predeterminado global y se colaba en cotizaciones de otros inmuebles).
  // Bug real reportado por el usuario, 2026-11-24 (seguimiento del fix de PDBT
  // bimestral): guardarPlantillaTarifa() (textosGlobales.js) ya filtra desde el
  // 2026-11-16 cualquier texto con una cifra/monto congelado sin token {{...}} ANTES
  // de guardarlo en la plantilla -- pero esa limpieza solo corre al GUARDAR; una
  // plantilla guardada ANTES de ese fix puede seguir cargando una cifra vieja
  // congelada (ej. "...facturado cada mes, no cada mes, para este recibo" con montos
  // de OTRO estudio ya calculados adentro). Este chequeo (hasOwnProperty) nunca
  // revisaba el CONTENIDO de la plantilla al leerla, solo si existia la llave -- asi
  // que una plantilla contaminada de antes seguia ganando sobre el texto fresco
  // recien calculado. Se aplica aqui el mismo filtro, tambien al leer.
  const tienePlantillaTarifa = Object.prototype.hasOwnProperty.call(_plantillaTarifaActual, id)
    && !textoTieneCifraOConclusionSinToken(_plantillaTarifaActual[id]);
  const base = tienePlantillaTarifa ? _plantillaTarifaActual[id] : textoDefecto;
  const textoCrudo = tieneProyecto ? corregirErratas(_overridesActuales[id]) : base;
  // Mientras NO se esta editando, se muestra con los tokens {{...}} ya resueltos
  // (si trae alguno); al dar clic para editar, se muestra el texto crudo (con los
  // tokens sin resolver) para poder editarlos como texto normal -- si se mostrara ya
  // resuelto tambien al editar, guardar el resultado habria "horneado" el numero de
  // ese momento como texto fijo, perdiendo el token para siempre en el primer blur.
  e.textContent = sustituirCamposDinamicos(textoCrudo, _rActual);
  e.addEventListener('focus', () => { e.textContent = textoCrudo; });
  e.addEventListener('paste', (ev) => {
    ev.preventDefault();
    const texto = (ev.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, texto);
  });
  e.addEventListener('focusout', () => _onEditarTextoActual(id, e.textContent, base));
  wrap.append(e);
  if (tienePlantillaTarifa && !tieneProyecto) {
    wrap.append(el('span', 'nota-texto-global', '🏷️ Usa la plantilla revisada de esta tarifa'));
  }
  if (tieneProyecto) wrap.classList.add('campo-editado');
  // El guardado YA es automatico al perder el foco (listener 'focusout' arriba) -- el
  // boton "💾 Guardar" es un disparador explicito del MISMO guardado (pedido explicito
  // del usuario, 2026-11-13: "el boton guardar si se debe quedar... es para guardar
  // ediciones por si hago cambios a algun machote"), para no depender de que el clic
  // siguiente quite el foco del campo. YA NO promueve nada a predeterminado global (esa
  // parte se quito el mismo dia -- ver nota arriba en `base`).
  if (_bloqueadaActual) {
    wrap.append(el('span', 'nota-texto-oculto', '🔒 Estudio congelado -- no editable'));
    return wrap;
  }
  const btnGuardar = document.createElement('button');
  btnGuardar.type = 'button';
  btnGuardar.className = 'btn-guardar-texto';
  btnGuardar.textContent = '💾 Guardar';
  btnGuardar.title = 'Guarda este texto para este estudio.';
  btnGuardar.addEventListener('click', () => _onEditarTextoActual(id, e.textContent, base));
  wrap.append(btnGuardar);
  // oculto siempre es false en este punto (el caso oculto=true ya regresó arriba) --
  // este boton siempre apaga, nunca muestra (ese camino lo cubre el renglon compacto
  // de arriba).
  const btnOcultar = document.createElement('button');
  btnOcultar.type = 'button';
  btnOcultar.className = 'btn-ocultar-texto';
  btnOcultar.textContent = '🙈 Apagar';
  btnOcultar.title = 'Apagar este párrafo -- no aparece en el estudio final.';
  btnOcultar.addEventListener('click', () => _onOcultarTextoActual(id, true));
  wrap.append(btnOcultar);
  return wrap;
}

// Parrafo/bloque CALCULADO (Parte 1 del encargo "Arreglar la conclusión vieja y los
// textos guardados", 2026-11-20 -- caso real: COBAEP Plantel 26, la conclusión del
// comparativo seguía citando las cifras de una versión anterior y mezclada del
// estudio, contradiciendo sus propias tablas ya corregidas): su contenido depende
// SIEMPRE de las cifras actuales del estudio (diferencias de inversión, ahorro,
// paneles y recuperación entre el escenario calculado y el de verificación) -- un
// texto editado/guardado para estos párrafos NUNCA se imprime, ni en pantalla ni (por
// construcción: el PDF/Excel leen el DOM ya renderizado, ver propuestaDom.js/excel.js)
// en el documento del cliente. A diferencia de campoEditableConId(), esta función NO
// consulta _overridesActuales/_plantillaTarifaActual en absoluto -- siempre el texto
// recién calculado, de solo lectura, con una nota explícita. Un texto YA guardado en
// un proyecto viejo bajo el id que usaban antes estos párrafos (campoEditableConId con
// id fijo) queda huérfano -- nunca se lee ni se muestra, pero tampoco se borra.
function parrafoCalculado(tag, cls, texto) {
  const wrap = el('div', 'campo-editable campo-calculado');
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.textContent = texto;
  wrap.append(e);
  wrap.append(el('span', 'nota-texto-calculado', 'Párrafo calculado: se actualiza solo con las cifras del estudio, no se puede editar.'));
  return wrap;
}

function p(texto) { return textoEditable('p', null, texto); }

function siguienteTarjetaId() {
  return `s${_seccionActual}-card${_contadorTarjeta++}`;
}

// Texto chico editable, en linea (span, no bloque) -- version LIGERA de
// campoEditableConId(), mismo criterio que celdaEditable() (sin los botones de
// restaurar/ocultar, que no caben en un espacio chico como una tarjeta de metrica o
// una leyenda de grafica): solo el texto editable + el icono ✓/🌐✕ de aplicar a
// todas. Escribir de vuelta el texto original des-edita sola (mismo
// _onEditarTextoActual que celdaEditable/campoEditableConId), por eso no hace falta
// un boton de restaurar aparte. Reutilizado por etiquetaTarjeta() (tarjetas de
// metricas) y por las leyendas/etiquetas de charts.js (via secciones.js, que es quien
// construye estos nodos y se los pasa a charts.js -- charts.js no conoce overrides ni
// ids, solo recibe Nodes u strings ya armados). Pedido explicito del usuario,
// 2026-11-05 continuacion 9: tarjetas y leyendas de graficas eran huecos documentados
// a proposito en una fase anterior ("deliberately left non-editable" / "not made
// editable"), cerrados aqui porque el usuario seguia reportando "textos sin la
// palomita" sin poder dar un ejemplo puntual.
// `idOverride`: id ESTABLE (no autoincremental) para usarlo dentro de encabezados que
// se llaman una sola vez por numero de seccion (ej. el titulo de bloqueCalculo()) --
// mismo criterio que subtitulo()/subtituloChico() con su parametro `clave`, para que
// el id no se desfase si el orden de llamadas cambia entre renders.
// `ajustarTexto`: transformacion opcional (texto) => texto aplicada al resultado final,
// venga del override de este proyecto, de la plantilla de tarifa o del texto por
// defecto -- ver corregirPalabraCadencia() abajo, el unico uso real hoy (bug 2026-12-17:
// el titulo de "Como se calculo" de la seccion 10 se clono con "MENSUAL" congelado de un
// machote GDMTO y Paseo Bravo, PDBT, lo generaba diciendo mensual aunque todo lo demas
// de ese estudio ya presenta en bimestres).
function textoChico(textoDefecto, idOverride, ajustarTexto) {
  const id = idOverride || siguienteTarjetaId();
  const tieneProyecto = Object.prototype.hasOwnProperty.call(_overridesActuales, id);
  // Bug real reportado por el usuario, 2026-11-24 (seguimiento del fix de PDBT
  // bimestral): guardarPlantillaTarifa() (textosGlobales.js) ya filtra desde el
  // 2026-11-16 cualquier texto con una cifra/monto congelado sin token {{...}} ANTES
  // de guardarlo en la plantilla -- pero esa limpieza solo corre al GUARDAR; una
  // plantilla guardada ANTES de ese fix puede seguir cargando una cifra vieja
  // congelada (ej. "...facturado cada mes, no cada mes, para este recibo" con montos
  // de OTRO estudio ya calculados adentro). Este chequeo (hasOwnProperty) nunca
  // revisaba el CONTENIDO de la plantilla al leerla, solo si existia la llave -- asi
  // que una plantilla contaminada de antes seguia ganando sobre el texto fresco
  // recien calculado. Se aplica aqui el mismo filtro, tambien al leer.
  const tienePlantillaTarifa = Object.prototype.hasOwnProperty.call(_plantillaTarifaActual, id)
    && !textoTieneCifraOConclusionSinToken(_plantillaTarifaActual[id]);
  let base = tienePlantillaTarifa ? _plantillaTarifaActual[id] : textoDefecto;
  if (ajustarTexto) base = ajustarTexto(base);
  const wrap = el('span', 'texto-chico-editable');
  const span = document.createElement('span');
  span.className = 'texto-editable-chico' + (tieneProyecto ? ' texto-editable-chico-editado' : '');
  span.contentEditable = _bloqueadaActual ? 'false' : 'true';
  if (_bloqueadaActual) span.title = 'Esta estudio está congelada -- no se puede editar.';
  span.spellcheck = false;
  span.dataset.textoId = id;
  let textoResuelto = tieneProyecto ? corregirErratas(_overridesActuales[id]) : base;
  if (ajustarTexto && tieneProyecto) textoResuelto = ajustarTexto(textoResuelto);
  span.textContent = textoResuelto;
  span.addEventListener('paste', (ev) => {
    ev.preventDefault();
    const texto = (ev.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, texto);
  });
  span.addEventListener('focusout', () => _onEditarTextoActual(id, span.textContent, base));
  wrap.append(span);
  if (_bloqueadaActual) return wrap;
  // Boton explicito "💾" -- mismo guardado que el focusout, pedido explicito del
  // usuario 2026-11-13 para no depender de que el siguiente clic quite el foco (ver
  // nota en campoEditableConId). Ya NO promueve a predeterminado global.
  const btnGuardar = document.createElement('button');
  btnGuardar.type = 'button';
  btnGuardar.className = 'btn-guardar-texto btn-guardar-texto-chico';
  btnGuardar.textContent = '💾';
  btnGuardar.title = 'Guarda este texto para este estudio.';
  btnGuardar.setAttribute('aria-label', btnGuardar.title);
  btnGuardar.addEventListener('click', (ev) => {
    ev.preventDefault();
    _onEditarTextoActual(id, span.textContent, base);
  });
  wrap.append(btnGuardar);
  return wrap;
}

function etiquetaTarjeta(textoDefecto) {
  const wrap = el('div', 'etiqueta etiqueta-tarjeta-editable');
  wrap.append(textoChico(textoDefecto));
  return wrap;
}

function tarjetas(items) {
  const cont = el('div', 'tarjetas-metricas');
  for (const [valor, etiqueta] of items) {
    const m = el('div', 'metrica');
    const v = el('div', 'valor');
    v.textContent = valor;
    m.append(v, etiquetaTarjeta(etiqueta));
    cont.append(m);
  }
  return cont;
}

// Celda de tabla editable -- version LIGERA de campoEditableConId() (sin los botones
// de restaurar/global/ocultar que campoEditableConId agrega como hermanos, que no caben
// dentro de una celda de tabla sin romper el layout cuando hay muchas filas). Reutiliza
// el MISMO almacen de overrides (_overridesActuales/_plantillaTarifaActual) y el mismo
// callback de guardado (_onEditarTextoActual) que los parrafos sueltos -- escribir de
// vuelta el texto original en una celda ya la "des-edita" sola al perder el foco (mismo
// comportamiento que onEditarTexto en app.js ya hace para parrafos), asi que no hace
// falta un boton de restaurar aparte aqui. Pedido explicito del usuario, 2026-11-05:
// "que todo texto [y] tabla se pueda editar". Deliberadamente NO se usa en columnas de
// montos/porcentajes calculados (ver tabla() abajo, parametro `id`) -- el usuario pidio
// explicitamente no abrir la puerta a que un numero del motor se pueda sobreescribir en
// silencio como si fuera texto libre; solo etiquetas/encabezados/descripciones.
function celdaEditable(id, textoDefecto) {
  const tieneProyecto = Object.prototype.hasOwnProperty.call(_overridesActuales, id);
  // Bug real reportado por el usuario, 2026-11-24 (seguimiento del fix de PDBT
  // bimestral): guardarPlantillaTarifa() (textosGlobales.js) ya filtra desde el
  // 2026-11-16 cualquier texto con una cifra/monto congelado sin token {{...}} ANTES
  // de guardarlo en la plantilla -- pero esa limpieza solo corre al GUARDAR; una
  // plantilla guardada ANTES de ese fix puede seguir cargando una cifra vieja
  // congelada (ej. "...facturado cada mes, no cada mes, para este recibo" con montos
  // de OTRO estudio ya calculados adentro). Este chequeo (hasOwnProperty) nunca
  // revisaba el CONTENIDO de la plantilla al leerla, solo si existia la llave -- asi
  // que una plantilla contaminada de antes seguia ganando sobre el texto fresco
  // recien calculado. Se aplica aqui el mismo filtro, tambien al leer.
  const tienePlantillaTarifa = Object.prototype.hasOwnProperty.call(_plantillaTarifaActual, id)
    && !textoTieneCifraOConclusionSinToken(_plantillaTarifaActual[id]);
  const base = tienePlantillaTarifa ? _plantillaTarifaActual[id] : textoDefecto;
  const span = document.createElement('span');
  span.className = 'celda-editable' + (tieneProyecto ? ' celda-editada' : tienePlantillaTarifa ? ' celda-con-global' : '');
  span.contentEditable = _bloqueadaActual ? 'false' : 'true';
  span.spellcheck = false;
  span.dataset.textoId = id;
  span.textContent = tieneProyecto ? corregirErratas(_overridesActuales[id]) : base;
  span.title = _bloqueadaActual
    ? 'Esta estudio está congelada -- no se puede editar.'
    : tieneProyecto
    ? 'Editado para este cliente -- borra el texto y vuelve a escribir el original para restaurar el de fábrica.'
    : 'Clic para editar esta etiqueta/descripción (los montos y porcentajes calculados no son editables aquí).';
  span.addEventListener('paste', (ev) => {
    ev.preventDefault();
    const texto = (ev.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, texto);
  });
  span.addEventListener('focusout', () => _onEditarTextoActual(id, span.textContent, base));
  const frag = document.createDocumentFragment();
  frag.append(span);
  if (_bloqueadaActual) return frag;
  // Boton explicito "💾" -- mismo guardado que el focusout (ver nota en
  // campoEditableConId, 2026-11-13). Ya NO promueve a predeterminado global. El
  // apagado de la celda vive en botonOcultarColFila (columna/fila completa, más abajo
  // en tabla()), no aquí -- "✕" suelto aquí chocaría con el "✕" de ese otro botón que
  // vive junto a esta misma celda, por eso se usa el icono "💾" en vez de "✓/✕".
  const btnGuardar = document.createElement('button');
  btnGuardar.type = 'button';
  btnGuardar.className = 'btn-guardar-texto btn-guardar-texto-celda';
  btnGuardar.textContent = '💾';
  btnGuardar.title = 'Guarda este texto para este estudio.';
  btnGuardar.setAttribute('aria-label', btnGuardar.title);
  btnGuardar.addEventListener('click', (ev) => {
    ev.preventDefault();
    _onEditarTextoActual(id, span.textContent, base);
  });
  frag.append(btnGuardar);
  return frag;
}

// textCols: indices de columnas que llevan texto explicativo largo (no un numero/monto) --
// esas van alineadas a la izquierda y con ajuste de linea normal, en vez del alineado a la
// derecha + "una sola linea" que se usa por defecto para columnas de numeros. Sin esto, una
// columna como "Como se abate... con el SFV propuesto" (parrafos largos) se alineaba a la
// derecha como si fuera un importe, y su encabezado forzaba la tabla entera a estirarse en
// una sola linea -- el resultado se veia roto y se salia de su recuadro (reportado por el
// usuario, 2026-11-01).
// `id`: si se da, hace editables los encabezados + la columna 0 (etiquetas/nombres de fila)
// + las columnas listadas en textCols (descripciones largas) -- NUNCA las columnas "num"
// (montos/porcentajes calculados), ver celdaEditable() arriba. Sin `id` (default), la
// tabla se comporta exactamente igual que antes -- texto plano, no editable.
// Boton chico "✕"/"↺" para ocultar/reactivar una columna o fila entera de una tabla --
// pedido explicito del usuario, 2026-11-05: "permite eliminar columnas o renglones de
// las tablas". MISMO patron reversible que el resto del proyecto (graficoToggle,
// toggleSeccionIndividual): nunca borra de verdad, solo marca oculto.
function botonOcultarColFila(oculto, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-ocultar-col-fila';
  btn.textContent = oculto ? '↺' : '✕';
  btn.title = oculto ? 'Mostrar de nuevo' : 'Ocultar (no se incluirá en el PDF ni en lo que vería el cliente)';
  btn.addEventListener('click', (ev) => { ev.preventDefault(); onClick(); });
  return btn;
}

// `id`: ademas de activar edicion de celdas (celdaEditable, ver arriba), cuando se da
// tambien activa el ocultado de columnas/filas individuales -- mismo id compartido con
// graficoToggle() (apagado de la tabla COMPLETA) y con tablaF() en propuesta.js (el
// mismo filtro aplicado al PDF). Una columna/fila oculta NUNCA se quita del DOM aqui --
// se queda atenuada (clase col-oculta-tabla/fila-oculta-tabla) con su propio boton para
// reactivarla, igual que el resto de "lo apagado" en este proyecto se sigue viendo en
// la vista de edicion del admin.
// `idsFilas`: claves ESTABLES por fila (mismo largo que `filas`), para tablas armadas
// con filas CONDICIONALES -- ej. g03-calc-pasos, donde "+ 2% de baja tensión"/
// "Bonificación por factor de potencia" solo aparecen si ese recibo los trae. Sin esto,
// el id de celda de cada fila se arma con su INDICE (`${id}-r${fi}c${i}`) -- si dos
// clientes tienen distintas filas presentes, el indice de las filas de ABAJO se corre,
// y una celda editada en un cliente (ej. renombrar "Subtotal") queda guardada bajo un
// indice que en otro cliente apunta a una fila distinta. Bug real reportado por el
// usuario, 2026-11-11 ("todos los textos que edité no salen en la estudio nueva"),
// mismo patron ya corregido para parrafos sueltos (ver commits 9ecd60a/6b712ab) pero
// aqui aplicado a celdas de tabla. Si no se pasa, el comportamiento es IDENTICO al de
// siempre (usa el indice `fi`).
function tabla(headers, filas, { small = false, textCols = [], id = null, idsFilas = null } = {}) {
  const wrap = el('div', 'tabla-wrap');
  const t = el('table', 'tabla-seccion' + (small ? ' tabla-chica' : ''));
  // data-tabla-id: identifica la tabla en el DOM para reglas de CSS puntuales (ver
  // "table-layout: fixed" de g04-calc-franjas en styles.css) -- mismo id que ya usan
  // graficoToggle()/tablaF()/dibujarTabla() (propuestaDom.js), expuesto aqui tambien en
  // el <table> mismo en vez de inferirlo de la celda editable del encabezado.
  if (id != null) t.dataset.tablaId = id;
  const clase = (i) => (i === 0 ? null : textCols.includes(i) ? 'texto' : 'num');
  const esEditable = (i) => id != null && (i === 0 || textCols.includes(i));
  const colsOcultas = id != null ? new Set(_columnasOcultasActual[id] || []) : new Set();
  const filasOcultas = id != null ? new Set(_filasOcultasActual[id] || []) : new Set();
  const thead = el('thead');
  const trh = el('tr');
  headers.forEach((h, i) => {
    const claseBase = clase(i);
    const th = document.createElement('th');
    if (claseBase) th.className = claseBase;
    if (colsOcultas.has(i)) th.classList.add('col-oculta-tabla');
    if (esEditable(i)) th.append(celdaEditable(`${id}-h${i}`, h)); else th.append(document.createTextNode(h));
    if (id != null) {
      const ocultaCol = colsOcultas.has(i);
      th.append(botonOcultarColFila(ocultaCol, () => _onToggleColumnaActual(id, i, ocultaCol)));
    }
    trh.append(th);
  });
  if (id != null) trh.append(el('th', 'th-accion-tabla', ''));
  thead.append(trh);
  const tbody = el('tbody');
  filas.forEach((fila, fi) => {
    const ocultaFila = filasOcultas.has(fi);
    const tr = el('tr', ocultaFila ? 'fila-oculta-tabla' : null);
    const claveFila = idsFilas && idsFilas[fi] != null ? idsFilas[fi] : fi;
    fila.forEach((c, i) => {
      const claseBase = clase(i);
      const td = document.createElement('td');
      if (claseBase) td.className = claseBase;
      if (colsOcultas.has(i)) td.classList.add('col-oculta-tabla');
      if (esEditable(i)) td.append(celdaEditable(`${id}-r${claveFila}c${i}`, String(c))); else td.append(document.createTextNode(String(c)));
      tr.append(td);
    });
    if (id != null) {
      const tdAccion = el('td', 'td-accion-tabla');
      tdAccion.append(botonOcultarColFila(ocultaFila, () => _onToggleFilaActual(id, fi, ocultaFila)));
      tr.append(tdAccion);
    }
    tbody.append(tr);
  });
  t.append(thead, tbody);
  wrap.append(t);
  if (id != null && (colsOcultas.size || filasOcultas.size)) {
    const partes = [];
    if (colsOcultas.size) partes.push(`${colsOcultas.size} columna(s)`);
    if (filasOcultas.size) partes.push(`${filasOcultas.size} fila(s)`);
    // Clase 'nota-admin-oculto' (no solo 'nota'): bug real reportado por el usuario,
    // 2026-11-10 -- esta nota es SOLO para el admin en pantalla, pero como las
    // secciones genericas se dibujan en el PDF leyendo cualquier texto "huerfano" del
    // DOM (ver dibujarSeccionGenerica en propuestaDom.js), se colaba tal cual en el
    // PDF que ve el cliente, avisandole que se ocultaron filas/columnas -- justo lo
    // contrario de lo que se queria. Ahora se excluye por clase (CLASES_OMITIR en
    // propuestaDom.js), igual que el resto de "lo apagado" de este proyecto.
    wrap.append(el('p', 'nota nota-admin-oculto', `🚫 ${partes.join(' y ')} oculta(s) de esta tabla -- no se incluirán en el PDF ni en lo que vería el cliente, atenuadas aquí solo como referencia.`));
  }
  return wrap;
}

function avisoCream(texto) { return textoEditable('div', 'aviso-cream', texto); }
// Antes NO pasaba por textoEditable (hueco real, encontrado en el barrido sistematico
// de 2026-11-05: era el unico tipo de aviso sin edicion/guardado, a diferencia de
// avisoCream que ya la tenia desde antes).
function avisoRojo(texto) { return textoEditable('div', 'nota aviso', texto); }

function detalle(resumen, nodoOArray) {
  const d = el('details', 'detalle-calculo');
  const s = el('summary', null, 'Ver detalle del cálculo');
  void resumen;
  d.append(s);
  const cont = el('div', 'detalle-calculo-cuerpo');
  for (const n of Array.isArray(nodoOArray) ? nodoOArray : [nodoOArray]) cont.append(n);
  d.append(cont);
  return d;
}

// Encabezado compartido para un GRUPO de graficos/tablas que explican casi lo mismo
// (ej. la grafica de generacion vs. consumo real del historial, y la de generacion vs.
// consumo extrapolado -- ver s07) -- pedido explicito del usuario, 2026-11-05: no solo
// poder apagar cada uno por separado, sino que sea obvio en el panel que son
// ALTERNATIVAS entre si, no una lista plana de checkboxes sin relacion. No se usan
// radios (no son estrictamente excluyentes: a veces conviene mostrar ambos a un
// cliente) -- son checkboxes independientes bajo un mismo titulo "elige cual mostrar".
// Editable (textoEditable, mismo patron que p()) -- hueco real encontrado en el
// barrido final de 2026-11-05 continuacion 9: era texto explicativo real (mismo nivel
// que un aviso/parrafo), pero se insertaba con el() plano, sin pasar por el sistema
// de edicion.
function grupoGraficosAlternativos(titulo) {
  return textoEditable('div', 'grupo-graficos-alternativos-header', `🔀 ${titulo}`);
}

// Toggle individual de UN grafico/tabla visual dentro de una seccion -- independiente
// del toggle de la seccion completa (toggleSeccionIndividual) y del de "Como se
// calculo" (bloqueCalculo). Pedido explicito del usuario, 2026-11-05: "que todo todo,
// secciones, graficos se puedan apagar, ocultar". `id` es un identificador ESTABLE
// (no depende del texto) compartido con propuesta.js (el PDF lee el mismo
// r.graficosExcluidos por el mismo id) -- asi apagar un grafico aqui tambien lo quita
// del PDF, sin necesitar un segundo mecanismo aparte.
// Pedido explicito del usuario, 2026-11-05 (vista admin de lo apagado): "que lo
// que se marque como desconectado apagado o eliminado se pueda visualizar" -- el
// contenido apagado NUNCA desaparece de la vista de edicion (solo del PDF y de lo
// que recibiria un cliente), se queda atenuado con una etiqueta, igual que ya
// hacia bloqueCalculo() con su "Apagado: no se incluira..." -- antes graficoToggle
// hacia lo contrario (quitaba el contenido entero y lo sustituia por una nota),
// inconsistente con ese otro patron y con lo que el usuario esperaba ver.
function graficoToggle(id, etiqueta, nodo, { notaAlternativa } = {}) {
  const excluido = _graficosExcluidosActual.includes(id);
  const cont = el('div', 'grafico-togglable' + (excluido ? ' grafico-apagado' : ''));
  const wrap = el('label', 'toggle-seccion toggle-grafico');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !excluido;
  input.addEventListener('change', () => _onToggleGraficoActual(id, input.checked));
  wrap.append(input, document.createTextNode(` Mostrar: ${etiqueta}`));
  cont.append(wrap);
  // Pedido explicito del usuario, 2026-11-14: "se siguen viendo los elementos apagados
  // que ya no se van a utilizar" -- antes, apagada esta grafica/tabla, el contenido
  // real NUNCA se quitaba del DOM (solo se atenuaba con CSS, decision explicita del
  // 2026-11-05) -- ahora, apagada, no se construye/agrega el contenido en absoluto.
  // Solo queda el checkbox "Mostrar: X" (sin marcar), que ya es el control para
  // reactivarla -- nada de nota aparte ni nota-alternativa, para no dejar ningun hueco.
  if (excluido) return cont;
  // id estable derivado del propio id del grafico (no siguienteTextoId()) -- esta nota
  // es condicional (algunas llamadas la traen, otras no, a veces segun datos del
  // cliente), asi que un contador secuencial se hubiera desfasado entre renders
  // distintos. Hueco real encontrado en el barrido final de 2026-11-05 continuacion 9.
  if (notaAlternativa) cont.append(campoEditableConId('p', 'nota-grafico-alternativo', notaAlternativa, `${id}-nota-alt`));
  // nodo puede ser un solo elemento o un arreglo (ej. g02-datos-recibo agrupa 2
  // tablas bajo un solo toggle) -- mismo patron que bloqueCalculo()/detalle().
  for (const n of Array.isArray(nodo) ? nodo : [nodo]) cont.append(n);
  return cont;
}

const ESTADOS = {
  comprobado: ['Comprobado', 'Respaldado por una fuente identificada (el recibo, un cálculo verificado).'],
  declarado: ['Declarado', 'Proporcionado por una persona, pendiente de verificar.'],
  supuesto: ['Supuesto', 'Adoptado como criterio para poder calcular.'],
  pendiente: ['Pendiente', 'Información o validación todavía faltante.'],
};
// ¿Hay un documento/lectura del recibo que respalde los datos? (leido por OCR/texto nativo, o el PDF
// original adjunto). Sin eso, los datos son capturados a mano: "Declarado", nunca "Comprobado".
function tieneRespaldoRecibo(r, leido) {
  return !!(leido || (r.archivosRecibo && r.archivosRecibo.length));
}
function badgeEstado(tipo) {
  const [texto, titulo] = ESTADOS[tipo] || ESTADOS.supuesto;
  const b = el('span', `badge-estado badge-${tipo}`, texto);
  b.title = titulo;
  return b;
}

// Secciones 23/24/25 dependen de datos que pueden no existir todavia (documento de
// verificacion en sitio adjunto, o numero de paneles que esa verificacion sugiere) --
// pedido explicito del usuario: "si no existe o no se sube verificacion en sitio no se
// abren esas secciones correspondientes". A diferencia del toggle manual
// (seccionesActivas, el usuario decide apagar/prender), esto es automatico: la seccion
// simplemente no existe todavia, ni como placeholder "pendiente", hasta que haya datos.
export function seccionTieneDatos(numero, r) {
  if (numero === 18) return !!(r.archivosVerificacion && r.archivosVerificacion.length); // documento verificacion en sitio
  if (numero === 19 || numero === 20) return !!r.escenarioVerificado; // proyecto/comparativo segun la verificacion
  return true;
}

// Orden NATURAL por defecto de las 25 secciones -- pedido explicito del usuario,
// 2026-11-10: "nuestro calculo" (secciones 6-11, sistema propuesto/produccion/
// ambiental/ahorro/presupuesto) se muestra primero, pero el cliente debe ver PRIMERO
// el proyecto segun la verificacion en sitio de la agencia estatal (seccion 19) y
// DESPUES nuestro propio analisis -- asi que 19 se adelanta a justo antes de la 6. El
// comparativo (seccion 20, que compara ambos) se queda donde ya estaba -- el usuario
// pidio explicitamente dejarlo "al final", no arrastrarlo junto con la 19.
const ORDEN_NATURAL_DEFAULT = [1, 2, 3, 4, 5, 19, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25];

// Orden PERSONALIZADO de secciones, si Isaac arrastro/movio alguna con las flechas del
// indice (ver moverSeccion en app.js) -- r.ordenSecciones es un array de numeros de
// seccion en el orden que se quiere mostrar. Si no esta definido, o si quedo
// desactualizado (ej. una seccion nueva que no existia cuando se guardo el orden, o
// una que ya no existe por seccionTieneDatos), se valida contra el orden natural
// (ORDEN_NATURAL_DEFAULT, no necesariamente 1..N): lo que sigue siendo valido se
// respeta en su posicion relativa, lo que falta se agrega al final -- nunca se pierde
// una seccion por un orden guardado viejo.
export function ordenSeccionesEfectivo(r) {
  const natural = ORDEN_NATURAL_DEFAULT.filter(n => n <= TITULOS_SECCIONES.length);
  const guardado = (r.ordenSecciones || []).filter(n => natural.includes(n));
  const faltantes = natural.filter(n => !guardado.includes(n));
  return [...guardado, ...faltantes];
}

// Posicion de cada seccion ENTRE LAS ACTIVAS, sin huecos -- pedido explicito del
// usuario: "si solo deje 5, va del 1 al 5, no se brinca". El PDF (propuesta.js) ya
// renumeraba asi; esto hace que la vista en pantalla (numero en el header de cada
// seccion + el indice) haga exactamente lo mismo. Tambien respeta el orden
// personalizado de ordenSeccionesEfectivo, si existe.
export function seccionesActivasEnOrden(r) {
  const excluidas = new Set(r.seccionesExcluidas || []);
  const activos = [];
  for (const n of ordenSeccionesEfectivo(r)) {
    if (seccionTieneDatos(n, r) && r.seccionesActivas.includes(bloqueDeSeccion(n)) && !excluidas.has(n)) activos.push(n);
  }
  return activos;
}

// Las decenas de "ver seccion N" escritas en el texto de cada seccion citaban el
// identificador INTERNO fijo (1-25), que NO es el numero que el cliente ve en pantalla --
// ese numero es la posicion dinamica entre las secciones activas, y cambia si el usuario
// reordena el indice o apaga una seccion anterior (funcionalidad que el propio usuario
// pidio esta sesion). Sin esto, cualquier reordenamiento deja las referencias cruzadas
// del texto apuntando al numero equivocado -- reportado en la auditoria de 2026-11-01.
// Uso: `sección ${refSeccion(19, r)}` en vez de escribir "sección 19" a mano.
//
// Corrección 4 (encargo 2026-11-19, "7 correcciones de salida"): cuando la seccion
// referida NO esta incluida (apagada a mano, o condicional sin datos -- ej. 17-20),
// esto regresaba el literal '(no incluida en esta estudio)', que llegaba impreso tal
// cual en frases como "(ver sección (no incluida en esta estudio))" -- confirmado en
// un PDF real (Colegio Puebla, PDBT, 221890413427). Este helper se usa en ~60 lugares
// de este archivo, casi siempre como `sección ${refSeccion(N, r)}` dentro de una frase
// mas larga -- reescribir cada una de esas 60 frases para omitir la clausula completa
// sin dejar un hueco gramatical (ej. "(ver sección )." o "en la sección .") es trabajo
// de otra escala. En su lugar, el reemplazo nunca es un literal roto ni un numero
// inventado: "correspondiente" ocupa el mismo lugar gramatical que un numero
// ("sección correspondiente"/"secciones correspondientes") sin afirmar nada falso ni
// imprimir nunca la frase original.
// ¿La seccion citada SI forma parte de este documento? (activa y con datos) -- para no remitir
// a una seccion que el lector no tiene.
function seccionActivaEnDoc(numero, r) {
  return seccionesActivasEnOrden(r).includes(numero);
}
function refSeccion(numero, r) {
  const pos = seccionesActivasEnOrden(r).indexOf(numero) + 1;
  return pos > 0 ? String(pos) : 'correspondiente';
}

// Toggle INDIVIDUAL por seccion (no por bloque completo) -- pedido explicito del
// usuario, 2026-11-05: "quiero que todo todo, secciones... se puedan apagar, ocultar".
// Antes este checkbox apagaba el BLOQUE entero (arrastrando a sus secciones hermanas,
// ver seccionesDelBloque); ahora apaga/prende SOLO esta seccion, via r.seccionesExcluidas
// (numeros de seccion, no claves de bloque). El bloque sigue existiendo como atajo para
// apagar/prender VARIAS secciones de golpe (ver el control de "bloques rapidos" del
// indice en app.js/renderIndice) -- son dos controles sobre estados distintos, no el
// mismo interruptor: encender esta seccion individual tambien enciende su bloque si
// estaba apagado (ver onToggleSeccion en app.js), para que el checkbox nunca se vea
// "prendido" sin que la seccion de verdad aparezca.
function toggleSeccionIndividual(r, numero, onToggle) {
  const bloque = bloqueDeSeccion(numero);
  const excluida = (r.seccionesExcluidas || []).includes(numero);
  const activo = !excluida;
  const wrap = el('label', 'toggle-seccion');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = activo;
  input.disabled = bloque === 'resumen';
  input.addEventListener('change', () => onToggle(numero, input.checked));
  wrap.append(input, document.createTextNode(
    bloque === 'resumen' ? ' Siempre incluida' : ' Incluir esta sección en la estudio final (pantalla y PDF)'));
  return wrap;
}

// "Cómo se calculó esta sección" -- bloque de formulas/cargos/tarifa reales (no
// generico), con su propio toggle INDEPENDIENTE del de la seccion (ver bloques.js /
// onToggleCalculo en app.js). Pedido explicito del usuario: debe mostrar de donde
// salen los numeros -- formula, cargos y tarifa reales del recibo que se esta
// cotizando -- y poder apagarse aparte al generar la cotizacion que se envia al
// cliente. Igual que con seccionesActivas, el bloque SIEMPRE se ve aqui en pantalla
// (para que Isaac lo revise); el estado del checkbox es lo que decide si entra o no
// a lo que se genera -- el PDF (propuesta.js) todavia no replica esta seccion, mismo
// alcance ya documentado para la edicion de texto (ver ESTADO.md).
// Corrige la palabra de cadencia (mensual/bimestral) dentro de un titulo/texto editable
// cuando contradice la presentacion real de ESTE estudio (r.esBimestral) -- bug real
// 2026-12-17: el titulo de "Cómo se calculó" de la sección 10 ("...GENERACIÓN PROMEDIO
// MENSUAL...") se guardó como "plantilla final revisada" clonando el machote GDMTO (no
// bimestral) y de ahí se copió, congelado, al propio textosEditados de CADA estudio al
// aplicar esa plantilla -- en un estudio PDBT real (Paseo Bravo, RPU 221890519420,
// esBimestral=true por tarifa) el título seguía diciendo "MENSUAL" aunque la tabla y el
// párrafo de abajo, en la misma sección, ya presentan todo en bimestres. Mismo criterio
// que parrafoCalculado()/el saneamiento de tarifaDoctrina.js: el texto se sigue editando
// libremente, solo esta UNA palabra se corrige sola para que nunca contradiga la
// cadencia real -- preserva mayúsculas/minúsculas de como estaba escrita, y nunca toca
// ningún número ni cifra.
function corregirPalabraCadencia(texto, esBimestral) {
  if (!texto) return texto;
  const conMismoEstilo = (match, destino) => {
    if (match === match.toUpperCase()) return destino.toUpperCase();
    if (match[0] === match[0].toUpperCase()) return destino[0].toUpperCase() + destino.slice(1).toLowerCase();
    return destino.toLowerCase();
  };
  if (esBimestral) {
    texto = texto.replace(/\bmensuales\b/gi, (m) => conMismoEstilo(m, 'bimestrales'));
    texto = texto.replace(/\bmensual\b/gi, (m) => conMismoEstilo(m, 'bimestral'));
  } else {
    texto = texto.replace(/\bbimestrales\b/gi, (m) => conMismoEstilo(m, 'mensuales'));
    texto = texto.replace(/\bbimestral\b/gi, (m) => conMismoEstilo(m, 'mensual'));
  }
  return texto;
}

function bloqueCalculo(numero, nodoOArray, r) {
  const bloque = bloqueDeSeccion(numero);
  const activo = _calculosActivosActual.includes(bloque);
  const cont = el('div', 'calculo-detalle' + (activo ? '' : ' calculo-detalle-apagado'));
  const header = el('div', 'calculo-detalle-header');
  // Editable (textoChico, id ESTABLE por numero de seccion) -- hueco real encontrado
  // en el barrido final de 2026-11-05 continuacion 9: este titulo se veia identico a
  // un subtitulo() normal (mismo nivel h3) pero nunca paso por el sistema de edicion.
  const h3Calculo = document.createElement('h3');
  h3Calculo.append(textoChico('📐 Cómo se calculó', `s${numero}-calculo-titulo`,
    r ? (t) => corregirPalabraCadencia(t, r.esBimestral) : null));
  header.append(h3Calculo);
  const wrap = el('label', 'toggle-seccion toggle-calculo');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = activo;
  input.addEventListener('change', () => _onToggleCalculoActual(bloque, input.checked));
  // Este checkbox apaga/prende el BLOQUE completo (puede abarcar 2-3 secciones que se
  // refieren entre si, ver bloques.js), no solo esta seccion individual -- antes el texto
  // no lo decia, lo que hacia parecer una seccion independiente cuando no lo era
  // (hallazgo de la auditoria de 2026-11-01).
  const hermanas = r ? seccionesDelBloque(bloque).filter(n => n !== numero) : [];
  const textoHermanas = hermanas.length
    ? ` (aplica también a ${hermanas.length > 1 ? 'las secciones' : 'la sección'} ${hermanas.map(n => refSeccion(n, r)).join(' y ')})`
    : '';
  wrap.append(input, document.createTextNode(` Incluir este detalle en la estudio final (pantalla)${textoHermanas}`));
  header.append(wrap);
  cont.append(header);
  // Pedido explicito del usuario, 2026-11-14: "se siguen viendo los elementos apagados
  // que ya no se van a utilizar" -- antes, apagado este bloque SOLO se atenuaba con CSS
  // (calculo-detalle-apagado) pero el contenido completo (cuerpo) seguia en el DOM,
  // ocupando espacio. Ahora, apagado, NO se construye/agrega el cuerpo en absoluto --
  // solo queda el encabezado (titulo + checkbox), que ya es el control para reactivarlo.
  if (!activo) return cont;
  const cuerpo = el('div', 'calculo-detalle-cuerpo');
  for (const n of Array.isArray(nodoOArray) ? nodoOArray : [nodoOArray]) cuerpo.append(n);
  cont.append(cuerpo);
  return cont;
}

// Vista admin de lo apagado (pedido explicito del usuario, 2026-11-05): una
// seccion apagada (individual o porque su bloque completo esta apagado) NUNCA
// desaparece de esta pantalla -- renderSecciones() en app.js ya la renderiza
// igual (solo el PDF filtra de verdad), aqui solo se le agrega la clase
// 'seccion-apagada' (atenuada + borde punteado, ver CSS) y una etiqueta visible
// en el header, para que sea obvio de un vistazo cuales secciones quedaron fuera
// sin tener que prenderlas para recordar que contenian.
function crearSeccion(numero, titulo, pregunta, r, onToggle) {
  _seccionActual = numero;
  _contadorTexto = 0;
  _contadorTarjeta = 0;
  const activos = seccionesActivasEnOrden(r);
  const pos = activos.indexOf(numero) + 1;
  const art = el('article', 'seccion' + (pos > 0 ? '' : ' seccion-apagada'));
  art.id = `seccion-${numero}`;
  const header = el('div', 'seccion-header');
  const etiquetaNumero = pos > 0 ? `${String(pos).padStart(2, '0')} de ${activos.length}` : '🚫 Apagada';
  header.append(el('div', 'seccion-numero' + (pos > 0 ? '' : ' seccion-numero-apagada'), etiquetaNumero));
  // La etiqueta "Sección Nº{numero}" que iba aqui se quito a peticion del usuario
  // (2026-11-12): aunque la intencion era solo para pantalla (admin), el recorrido
  // generico del PDF (dibujarSeccionGenerica/recorrer() en propuestaDom.js) la
  // dibujaba igual -- marcar un nodo como "esDecorativo" ahi solo evita que cuente
  // como contenido real para la deteccion de pagina en blanco, nunca evita que se
  // dibuje. Quitarla del DOM es lo unico que la saca de pantalla Y del PDF a la vez.
  header.append(tituloEditable(numero, titulo));
  // Editable con id ESTABLE (no siguienteTextoId()) -- hueco real encontrado en el
  // barrido final de 2026-11-05 continuacion 9: la "pregunta" de cada seccion (debajo
  // del titulo, ej. "¿Cuánto cuesta el sistema completo, con IVA?") es texto real que
  // se ve en las 25 secciones, pero nunca pasaba por el sistema de edicion. Usa id
  // estable (mismo criterio que tituloEditable/subtitulo) porque esta llamada ocurre
  // ANTES que los parrafos del cuerpo de la seccion -- si usara siguienteTextoId()
  // aqui, correria el contador y desfasaria los overrides YA guardados de TODOS los
  // parrafos siguientes de cada seccion (serian off-by-one contra ediciones previas).
  if (pregunta) header.append(campoEditableConId('p', 'seccion-pregunta', pregunta, `s${numero}-pregunta`));
  header.append(toggleSeccionIndividual(r, numero, onToggle));
  if (pos <= 0) header.append(el('p', 'nota', '🚫 Esta sección está apagada -- no se incluirá en el PDF ni en lo que vería el cliente. Se sigue mostrando aquí, atenuada, solo como referencia para ti.'));
  art.append(header);
  return art;
}

// ---------- 01: resumen ----------
function s01(r, _leido, onToggle) {
  const art = crearSeccion(1, 'Su proyecto, explicado en una página', 'Resultado principal: ¿cuánto cuesta y en cuánto se paga solo?', r, onToggle);
  art.append(p(`${r.titular} · ${r.domicilio || 'domicilio por confirmar'}`));
  art.append(p(`Servicio CFE ${r.noServicio || 'por confirmar'} · Estudio del ${r.fechaEstudio}.`));
  // Pedido explicito del usuario, 2026-11-10: "primero este el calculo de la agencia
  // estatal con los paneles que propone, y despues empiece nuestro analisis CON LA
  // COMPARATIVA" -- es decir, dentro de esta misma pagina-resumen: 1) el bloque de la
  // verificacion en sitio (agencia estatal) va primero, 2) la comparativa va justo
  // despues, como apertura de "nuestro analisis" (no al final), y 3) el resto de
  // nuestro propio calculo (vigencia/tarjetas/que-se-propone/cuanto-cuesta) sigue
  // despues de la comparativa. Las columnas de la tabla comparativa tambien se
  // reordenaron (verificacion primero, nuestro calculo despues) para que coincidan.
  const ev = r.escenarioVerificado;
  const nodosComparativo = [];
  if (ev) {
    art.append(subtitulo(1, 'verificacion-sitio', `Su proyecto según la verificación en sitio (ver sección ${refSeccion(19, r)})`));
    // BUG REAL encontrado y corregido 2026-11-11: este parrafo (y el avisoCream de mas
    // abajo, dentro de este mismo "if (ev)") usaban p()/avisoCream(), que consumen
    // siguienteTextoId() -- un contador SECUENCIAL. Como este bloque entero SOLO se
    // ejecuta cuando hay escenario verificado, el parrafo "Esta estudio es válida
    // hasta..." (unas lineas mas abajo, fuera de este if) tenia un id DISTINTO segun si
    // esta cotizacion tenia o no verificacion en sitio (s1-t2 sin verificacion, s1-t4
    // con ella) -- el mismo reporte real del usuario: "el texto del N13... dice [texto
    // viejo]" en vez del texto que el edito, porque su edicion se guardo bajo el id que
    // tenia MIENTRAS escribia (con o sin verificacion activa) y al aplicarse a otra
    // cotizacion con el estado de verificacion contrario, ese id ya apuntaba a OTRO
    // parrafo -- el parrafo real (con su id de ESE contexto) se quedaba sin override,
    // mostrando su texto de fabrica. Fix: id FIJO (mismo criterio que subtitulo() de
    // arriba) para que activar/desactivar la verificacion en sitio nunca vuelva a
    // desfasar ningun otro parrafo de esta seccion.
    art.append(campoEditableConId('p', null, `Mismo recibo, mismo cálculo -- solo cambia el número de paneles: ${ev.n} según la verificación en ` +
      `campo, en vez de los ${r.n} que calcula este estudio a partir del consumo real.`, 's1-verif-texto'));
    art.append(graficoToggle('g01-tarjetas-verificado-principales', 'Tarjetas: inversión, recuperación y ahorro año 1 (verificación en sitio)', tarjetas([
      [M(ev.investment), 'Lo que costaría el sistema, IVA incluido'],
      [ev.payback ? `${ev.payback.toFixed(1)} años` : 'N/D', 'En cuánto tiempo se pagaría solo'],
      [M(ev.ahorroAnual), 'Lo que ahorraría en el primer año'],
    ])));
    art.append(graficoToggle('g01-tarjetas-verificado-sistema', 'Tarjetas: paneles, ahorro neto y % de ahorro (verificación en sitio)', tarjetas([
      [`${ev.n} paneles`, `${r.moduloWp} W por módulo / ${ev.kwp.toFixed(2)} kWp`],
      [M(ev.ahorroAnual - ev.om1), 'Ahorro neto año 1, tras mantenimiento'],
      [PCT(ev.pctAhorro), 'Porcentaje de la factura que ahorraría'],
    ])));
    const dif = ev.diferenciaPaneles;
    // Pedido explicito del usuario, 2026-11-10 (despues): la tabla comparativa (paneles/
    // potencia/inversion/ahorro) se movio de aqui a JUSTO ANTES de "Que se propone"
    // (el №29 del editor), despues de las tarjetas de nuestro calculo. Los nodos se
    // siguen CREANDO aqui, en el mismo orden de siempre, y solo se insertan mas abajo:
    // avisoCream() consume siguienteTextoId() (s1-tN), y crearlo despues del aviso de
    // vigencia intercambiaria los ids y desfasaria las ediciones ya guardadas.
    nodosComparativo.push(subtitulo(1, 'comparativo-verificacion', `Comparativo: calculado vs. verificación en sitio (ver sección ${refSeccion(20, r)})`));
    nodosComparativo.push(graficoToggle('g01-comparativo-verificacion', 'Tabla comparativa calculado vs. verificación en sitio', tabla(['Concepto comparable', `Verificación en sitio (sección ${refSeccion(19, r)})`, `Nuestro cálculo (sección ${refSeccion(1, r)})`, 'Diferencia'], [
      ['Paneles', `${ev.n}`, `${r.n}`, dif === 0 ? 'Igual' : `${dif > 0 ? '+' : ''}${dif}`],
      // Diferencias calculadas con diferenciaRedondeada() -- Parte 4 del encargo
      // "Arreglar la conclusión vieja..." (2026-11-20): con los valores YA REDONDEADOS
      // tal como se muestran en las 2 celdas de la izquierda (nunca con la resta de
      // los crudos), para que nunca contradiga lo que el lector ve con sus propios
      // ojos (ej. "2.5 años" y "2.5 años" con una diferencia que no sea "0.0").
      ['Potencia', `${ev.kwp.toFixed(2)} kWp`, `${r.kwp.toFixed(2)} kWp`, `${diferenciaRedondeada(ev.kwp, r.kwp, 2).toFixed(2)} kWp`],
      ['Inversión, IVA incluido', M(ev.investment), M(r.investment), M(diferenciaRedondeada(ev.investment, r.investment, 2))],
      ['Ahorro anual', M(ev.ahorroAnual), M(r.ahorroAnual), M(ev.diferenciaAhorro)],
      // BUG REAL encontrado por el usuario, 2026-11-19 (prueba 1 del machote GDMTH,
      // caso Antiguo Edificio de Finanzas): esta celda mostraba recuperacionDiferencia()
      // (inversion extra ÷ ahorro extra -- "en cuántos años se pagarían solos los
      // paneles de más", un concepto DISTINTO) en vez de la resta simple que usa el
      // resto de la columna "Diferencia" -- con Finanzas salian 211.4 años ahí, cuando
      // la diferencia real es 8.9 − 5.8 = 3.1 años. Ese otro dato (Δinversión ÷
      // Δahorro) se queda SOLO como texto explicativo en la conclusión de la sección
      // "Comparativo: calculado vs. verificación en sitio" (s25 más abajo, variable
      // `anosExtra`), que ya lo explica bien -- aquí la columna vuelve a ser una resta
      // simple, igual que Paneles/Potencia/Inversión/Ahorro de las filas de arriba.
      ['Recuperación simple', ev.payback ? `${ev.payback.toFixed(1)} años` : 'N/D', r.payback ? `${r.payback.toFixed(1)} años` : 'N/D',
        (ev.payback != null && r.payback != null) ? `${diferenciaRedondeada(ev.payback, r.payback, 1).toFixed(1)} años` : '—'],
      ['% de ahorro de factura', PCT(ev.pctAhorro), PCT(r.pctAhorro), '—'],
    ], { small: true, id: 'g01-comparativo-verificacion' })));
    // Parrafo CALCULADO (Parte 1 del encargo "Arreglar la conclusión vieja...",
    // 2026-11-20) -- se construye con `dif` (diferencia de paneles entre escenarios),
    // mismo criterio que la conclusión de la sección 20: nunca se imprime un texto
    // editado/guardado aquí, ver parrafoCalculado() arriba.
    nodosComparativo.push(parrafoCalculado('div', 'aviso-cream', dif === 0
      ? 'El número de paneles coincide con el de la verificación en campo -- ambos escenarios salen iguales.'
      : `La verificación en campo sugiere ${Math.abs(dif)} panel${Math.abs(dif) === 1 ? '' : 'es'} ${dif > 0 ? 'más' : 'menos'} que lo que ` +
        'calcula este estudio a partir del consumo real del recibo -- ambos criterios son válidos y conviene presentarle al cliente las dos ' +
        'referencias antes de decidir el tamaño final. Ambos escenarios se calcularon con el mismo motor (mismo recibo, misma tarifa, ' +
        'mismos costos) -- no implica que ambos tamaños quepan físicamente en el espacio disponible.'));
  }
  // Quitado por completo, pedido explicito del usuario 2026-11-18: "no quiero una
  // fecha ni que ahi hable de los precios ni del provedor ni de revisar" -- este aviso
  // (vigencia + precios de materiales como provision de mercado) generaba confusion
  // repetida, el usuario lo probo varias veces y lo sigue rechazando aunque se
  // corrigiera la redaccion/gramatica/fecha -- la decision final es que no debe
  // aparecer en absoluto, ni en pantalla ni en el PDF (ver mismo cambio en
  // propuesta.js). El concepto de vigencia se retiro por completo despues (2026-11-20,
  // "Fecha del estudio al dia y SIN vigencia"): el documento es un analisis, no un
  // presupuesto, nunca caduca -- resultado.js ya no calcula r.fechaVigencia/r.vigenciaDias.
  art.append(graficoToggle('g01-tarjetas-principales', 'Tarjetas: inversión, recuperación y ahorro año 1', tarjetas([
    [M(r.investment), 'Lo que cuesta el sistema, IVA incluido'],
    [r.payback ? `${r.payback.toFixed(1)} años` : 'N/D', 'En cuánto tiempo se paga solo'],
    [M(r.ahorroAnual), 'Lo que ahorraría en el primer año'],
  ])));
  art.append(graficoToggle('g01-tarjetas-sistema', 'Tarjetas: paneles, ahorro neto y % de ahorro', tarjetas([
    [`${r.n} paneles`, `${r.moduloWp} W por módulo / ${r.kwp.toFixed(2)} kWp`],
    [M(r.ahorroAnual - r.om1), 'Ahorro neto año 1, tras mantenimiento'],
    [PCT(r.pctAhorro), 'Porcentaje de la factura que ahorraría'],
  ])));
  // Hallazgo 12, auditoria 2026-11-06: con consumo muy bajo, el mantenimiento (1% de la
  // inversión) puede superar el ahorro bruto del primer año -- la tarjeta de arriba
  // mostraba el numero negativo sin ningun aviso que explicara por que, facil de leer
  // como un error de captura en vez de un resultado valido del modelo.
  if (r.ahorroAnual - r.om1 < 0) {
    art.append(avisoCream(`El "ahorro neto año 1" sale negativo (${M(r.ahorroAnual - r.om1)}): con el consumo ` +
      'actual, el ahorro bruto que generarían los paneles no alcanza a cubrir ni el mantenimiento estimado del ' +
      'primer año. Esto es un resultado válido del modelo con este consumo tan bajo, no un error de captura -- ' +
      'revisar si el consumo del período/historial es representativo antes de presentar esta propuesta.'));
  }
  for (const n of nodosComparativo) art.append(n);
  art.append(subtitulo(1, 'que-se-propone', 'Qué se propone'));
  art.append(p(`Instalar un sistema conectado a red de ${r.n} paneles de ${r.moduloWp} W. Su producción anual ` +
    `estimada (horas-sol de ${r.horasUtiles} h/día, criterio del usuario) es de ${r.gen.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh/año. Se plantea ` +
    'medición neta, sujeta a contratación y autorización.'));
  art.append(subtitulo(1, 'cuanto-cuesta', 'Cuánto cuesta y en cuánto se paga solo'));
  // Auditoria ID 22 (2026-12): el payback principal ya es con ahorro NETO de mantenimiento
  // (ahorro bruto - 1 % anual de la inversion). La recuperacion del flujo a 25 años es otra
  // cuenta (incluye escalamiento anual de tarifa y reposicion del inversor) -- se dice asi.
  const flujoTxt = r.recuperacionAcumulada
    ? ` (ya descontando el mantenimiento anual; con el escalamiento de tarifa del ${r.escalamientoTarifaPct || 0}% anual y el cambio de inversor proyectado en el flujo a 25 años, la recuperación acumulada sería de ${r.recuperacionAcumulada.toFixed(1)} años)`
    : ' (ya descontando el mantenimiento anual)';
  const cad = cadenciaPeriodo(r.periodoDias, r.esBimestral);
  // Bug real reportado por el usuario, 2026-11-24: en un lote con la misma tarifa (ej.
  // PDBT), un servicio mostraba "bimestral" y otro, creado desde el mismo machote/
  // plantilla ya aprobado, seguia mostrando "32 días" -- texto VIEJO congelado de
  // cuando se guardo el machote/plantilla, de ANTES del fix de PDBT-siempre-bimestral.
  // aplicarMachoteAProyecto() (clientes.js) deliberadamente SI conserva texto con
  // cifras (solo lo marca para revision, nunca lo descarta) -- correcto para
  // redaccion editorial, pero estos 2 parrafos no son redaccion: son un HECHO
  // calculado (cadencia de facturacion + sus montos) que nunca debe quedar congelado
  // de otro servicio. parrafoCalculado() (igual que la conclusion del comparativo
  // calculado-vs-verificacion, 2026-11-20) ignora por completo cualquier override de
  // proyecto o de plantilla -- siempre las cifras/cadencia de ESTE estudio.
  art.append(parrafoCalculado('p', null, `El sistema completo cuesta ${M(r.investment)} (ya con IVA). Con el ahorro que generaría, ` +
    `esa inversión se recupera en aproximadamente ${r.payback ? r.payback.toFixed(1) + ' años' : 'un tiempo no calculable con el ahorro estimado actual'}${flujoTxt}. ` +
    `Después de ese tiempo, el ahorro de ${cad.frase} es ganancia, no recuperación de lo invertido.`));
  art.append(parrafoCalculado('p', null, `En el año de referencia se estima pasar de pagar ${M(r.annualbefore)} a ${M(r.annualafter)} al año. ` +
    `El promedio ${cad.adjetivo} sería ${M(r.annualafter / cad.periodosPorAnio)} en vez de ${M(r.annualbefore / cad.periodosPorAnio)} ` +
    `(un pago ${cad.frase}, según la facturación de este recibo). Son promedios de un modelo, no pagos fijos.`));
  // Aviso de transparencia cuando resultado.js calibro la tarifa de proyeccion contra
  // bimestres ya pagados (ver "Calibracion de la tarifa de PROYECCION..." en
  // resultado.js) -- hallazgo real 2026-12-17 (Paseo Bravo). El cliente/revisor debe
  // saber que "pagar antes" no sale solo de este recibo, sino calibrado contra su
  // propio historial, porque este recibo en particular fue un periodo de consumo
  // atipico (mucho mas bajo que su promedio).
  if (r.calibracionProyeccion && r.calibracionProyeccion.activa) {
    const cp = r.calibracionProyeccion;
    art.append(parrafoCalculado('p', null,
      `⚠️ Este recibo facturó ${cp.periodoKwh.toLocaleString('en-US')} kWh, muy por debajo del promedio real de ` +
      `${cp.kwhPromedioBimestral.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh ${cad.adjetivo} de este mismo servicio -- ` +
      `con ese consumo tan bajo, la tarifa $/kWh que implica este recibo (${M(cp.tasaOriginal)}) sale anormalmente alta. ` +
      `Para no sobreestimar "lo que pagaría sin paneles", el modelo ajustó la tarifa a ${M(cp.tasaCalibrada)}/kWh -- la que reproduce, ` +
      `con los mismos cargos fijos y porcentajes de este recibo, el promedio real ya pagado en los últimos ` +
      `${cp.periodosUsados} ${cad.adjetivo === 'bimestral' ? 'bimestres' : 'períodos'} (${M(cp.promedioHistoricoMonto)} ${cad.adjetivo}, impreso en el propio historial del recibo).`));
  }
  // Id FIJO (mismo motivo que s5-historial-intro/s2-aviso-nombre) -- los 2 parrafos de
  // arriba dejaron de consumir siguienteTextoId() al pasar a parrafoCalculado() en
  // esta misma sesion, asi que este aviso (antes el 3er/4to parrafo editable de la
  // seccion segun el caso) se habria corrido de id sin esto -- cualquier edicion ya
  // guardada bajo su id viejo se habria quedado huerfana, y un machote/plantilla con
  // texto en el id que este aviso ocuparia ahora se habria colado aqui por error.
  art.append(campoEditableConId('div', 'aviso-cream', 'El recibo permite comprobar el gasto actual; el ahorro futuro es una estimación ' +
    `condicionada. Se conserva el gasto observado de ${listaConceptos(r.meta.noReducibles)} sin anticipar ahorro ` +
    'adicional. Los precios deberán actualizarse antes de contratar.', 's1-aviso-precios'));
  return art;
}

// ---------- 02: recibo ----------
function s02(r, leido, onToggle) {
  const art = crearSeccion(2, 'Su recibo: datos comprobados', '¿Qué dice el recibo real, tal como se leyó?', r, onToggle);
  art.append(badgeEstado(tieneRespaldoRecibo(r, leido) ? 'comprobado' : 'declarado'));
  art.append(p(`Titular: ${r.titular}. Domicilio: ${(r.domicilio || 'por confirmar').replace(/\.$/, '')}.`));
  art.append(p(`Tarifa ${r.tarifa}: ${EXPLICACION_TARIFA[r.tarifa] || 'tarifa de CFE; consultar al emisor el detalle de su clasificación.'}`));
  if (r.tituloRecibo && r.tituloRecibo.trim().toUpperCase() !== r.titular.trim().toUpperCase()) {
    // Id FIJO (mismo motivo que s5-historial-intro, ver commit mas reciente): este
    // aviso solo aparece cuando el nombre del recibo no coincide con el titular -- si
    // eso difiere entre dos clientes, los parrafos de esta seccion que vienen despues
    // (avisoCream, bloqueMapa, etc.) se desfasarian de id.
    art.append(campoEditableConId('div', 'nota aviso', `El nombre impreso en el recibo de CFE es "${r.tituloRecibo}", distinto al nombre con el ` +
      `que se identifica este inmueble ("${r.titular}"). Verificar que ambos correspondan al mismo servicio antes de continuar.`, 's2-aviso-nombre'));
  }
  // Prompt consolidado PDBT v2, 2026-11-24, cambio 3 (§2): "si el recibo es bimestral
  // (≥45 días), como hoy. Si el recibo es mensual, los datos verificados del recibo
  // se quedan... pero el renglón de periodo se rotula «Período del recibo: N días (un
  // mes)» y se agregan dos renglones" -- el periodo del ESTUDIO en PDBT es siempre el
  // bimestre (dos meses), nazca el recibo mensual o bimestral; esta tabla es de
  // trazabilidad pura (nunca se inventa/altera el dato real del recibo, solo se le
  // agrega contexto cuando contradice la presentacion del resto del documento).
  const reciboEsMensualEnPdbtBimestral = r.esBimestral && r.periodoDias && r.periodoDias < 45;
  const filasRecibo = [
    [reciboEsMensualEnPdbtBimestral ? 'Período del recibo' : 'Período',
      `${r.periodoDias || '?'} días${reciboEsMensualEnPdbtBimestral ? ' (un mes)' : ''}`],
    ['Consumo del período', r.periodoKwh ? `${r.periodoKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh` : 'por confirmar'],
  ];
  if (reciboEsMensualEnPdbtBimestral) {
    filasRecibo.push(['Período del estudio (tarifa PDBT)', 'bimestre (2 meses)']);
    const ultimosDos = r.historial && r.historial.length >= 2 ? r.historial.slice(-2) : null;
    filasRecibo.push(['Consumo del último bimestre (del historial del recibo)', ultimosDos
      ? `${(ultimosDos[0].kwh + ultimosDos[1].kwh).toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`
      : 'por confirmar -- falta historial de al menos 2 períodos']);
  }
  // Datos del recibo (auditoria ID 22, punto 9): fechas del periodo, demanda contratada y
  // medida, kVArh y factor de potencia. Lo que no se capturo se dice asi, nunca se inventa.
  const rd = r.reciboDatos || {};
  const noCapt = 'no capturado';
  filasRecibo.splice(1, 0, ['Fechas del período facturado', rd.periodo || noCapt]);
  if (!r.esDomestica) {
    filasRecibo.push(['Demanda contratada', rd.demandaContratadaKw != null ? `${rd.demandaContratadaKw.toLocaleString('en-US', { maximumFractionDigits: 2 })} kW` : noCapt]);
    filasRecibo.push(['Demanda máxima medida', rd.demandaMedidaKw != null ? `${rd.demandaMedidaKw.toLocaleString('en-US', { maximumFractionDigits: 2 })} kW` : noCapt]);
    filasRecibo.push(['Energía reactiva (kVArh)', rd.kvarh != null ? `${rd.kvarh.toLocaleString('en-US', { maximumFractionDigits: 2 })} kVArh` : noCapt]);
    filasRecibo.push(['Factor de potencia', rd.factorPotenciaPct != null ? `${rd.factorPotenciaPct.toLocaleString('en-US', { maximumFractionDigits: 2 })} %` : noCapt]);
  }
  // textCols:[1] -- bug real reportado por el usuario, 2026-11-05 continuacion 11: "el
  // renglon 'periodo' si tiene palomita pero el dato '29 dias' no". Esta es una tabla de
  // TRAZABILIDAD (confirmar lo que se leyo del recibo: dias, kWh, kW de demanda) -- no
  // es un desglose financiero (a diferencia de g02-datos-recibo-b/g03-cargos, que si
  // muestran montos reales del recibo y se quedan protegidas a proposito). "29 dias"/
  // "2,400 kWh"/"50 kW" son datos capturados, no un resultado financiero calculado por
  // el motor -- mismo criterio que se aplico a g02-calc-mapa.
  const tablaDatoVerificado = tabla([tieneRespaldoRecibo(r, leido) ? 'Dato verificado' : 'Dato capturado (sin documento que lo respalde)', 'Valor'], filasRecibo, { textCols: [1], id: 'g02-datos-recibo-a' });
  const tablaTotalRecibo = tabla(['Total del recibo', 'Importe'], [
    ['Servicio con IVA (facturación del período)', M(r.facturacionPeriodo)],
    ['Alumbrado público (DAP)', M(r.dap || 0)],
    ['Pago recurrente del período', M(r.pagoRecurrentePeriodo)],
  ], { id: 'g02-datos-recibo-b' });
  art.append(graficoToggle('g02-datos-recibo', 'Tablas de datos verificados y total del recibo', [tablaDatoVerificado, tablaTotalRecibo]));
  // El adeudo anterior (arrastre) NO forma parte del pago recurrente del periodo: nota aparte.
  if (r.arrastre != null) {
    art.append(avisoCream(`Nota: el recibo trae un adeudo anterior de ${M(r.arrastre)}. Ese arrastre no forma parte del pago recurrente ` +
      'del período ni se usa en ningún cálculo de ahorro o recuperación.'));
  }
  // Nota: la aclaracion de "este recibo factura mensual pero PDBT se presenta en
  // bimestres" ya quedo integrada DENTRO de la tabla de arriba (filas "Período del
  // recibo"/"Período del estudio"/"Consumo del último bimestre", ver filasRecibo) --
  // antes de esto habia un parrafo aparte repitiendo lo mismo en prosa, ya redundante.
  art.append(avisoCream('Los datos de este recibo se usan como base de cálculo del estudio completo; cualquier ' +
    'corrección debe confirmarse contra el documento original de CFE.'));
  const bloqueMapa = [
    p(`Qué dato alimenta qué cálculo, para la tarifa ${r.tarifa}${r.esDomestica ? ' (doméstica, volumétrica)' : ''} -- ` +
      'cada fila dice de dónde sale el dato y a qué sección va a parar:'),
    // textCols:[1,2] -- la columna 2 ("Valor en este caso") tambien es de trazabilidad
    // (ej. "GDMTO", "8,640 kWh en 29 dias", "12 periodo(s) capturados"), no un resultado
    // financiero -- le faltaba a proposito (bug real reportado por el usuario). 2 de las
    // ~10 filas si muestran un monto/porcentaje (DAP, "Inversion resultante: $X", BT/
    // bonificacion) -- se dejan editables tambien porque la proteccion visual (marcado
    // dorado al editar) ya es suficiente salvaguarda, pedido explicito del usuario, y
    // porque el sistema de tabla() no soporta proteger una sola celda dentro de una
    // columna editable.
    graficoToggle('g02-calc-mapa', 'Tabla de qué dato alimenta qué cálculo', tabla(['Dato capturado', 'Para qué se usa (fórmula)', 'Valor en este caso'], mapaCamposCalculo(r), { small: true, textCols: [1, 2], id: 'g02-calc-mapa' })),
  ];
  if (leido) {
    bloqueMapa.push(
      p(`Y de dónde salió cada dato DE ESTE recibo en concreto -- esta trazabilidad es la base de todo lo de ` +
        `arriba: el número de paneles y el sistema propuesto (sección ${refSeccion(6, r)}), la producción estimada ` +
        `(sección ${refSeccion(7, r)}) y el presupuesto (sección ${refSeccion(11, r)}) se calculan a partir de estos ` +
        'mismos valores, nunca de una suposición aparte:'),
      graficoToggle('g02-calc-trazabilidad', 'Tabla de trazabilidad: cómo se obtuvo cada dato', tabla(['Dato', 'Cómo se obtuvo'], [
        ['Texto del PDF', leido.uso_ocr
          ? 'El PDF no traía texto seleccionable (o venía codificado) -- se usó reconocimiento óptico de caracteres (OCR, Tesseract.js) sobre la imagen del documento. El OCR es menos confiable que leer texto nativo; conviene cotejar los números contra el PDF original.'
          : 'El PDF traía texto nativo seleccionable -- se leyó directo del documento, sin OCR (más confiable que una imagen escaneada).'],
        ['Titular, domicilio, tarifa, No. de servicio', 'Se identifican con patrones de texto que buscan las etiquetas exactas que imprime CFE en ese recibo (p. ej. "NO. DE SERVICIO", "TARIFA:", el bloque entre "Ciudad de México" y "NO. DE SERVICIO" para nombre/domicilio).'],
        ['Período, días, kWh del período', 'Se lee la etiqueta "PERIODO FACTURADO" (par de fechas impresas) para calcular los días exactos, y el consumo en kWh impreso en el mismo recibo -- no se asume un período de 30 días fijo.'],
        ['Cargos (Suministro, Distribución, Energía, Capacidad, etc.)', `Se lee la tabla de desglose de cargos del recibo, identificando cada concepto por su nombre impreso y tomando el importe de la columna de total de esa fila (ver sección ${refSeccion(3, r)} para la fórmula que arma el pago con estos mismos importes).`],
        ['Columna "$/kW" (decide si estos cargos se facturan por potencia o por consumo)', leido.rate_kw_via_ocr != null
          ? (leido.rate_kw_via_ocr ? 'Detectada por OCR -- se recomienda confirmarla a simple vista contra el PDF antes de ofertar en firme.' : 'Detectada leyendo el texto nativo del PDF directamente.')
          : 'Capturada a mano por quien armó la estudio, revisando el recibo impreso.'],
        ['Historial de consumo (si el recibo lo trae)', `Se lee la tabla de histórico de consumo que algunos recibos de CFE traen impresa, mes por mes -- se usa para promediar el consumo base en vez de extrapolar un solo período (ver sección ${refSeccion(5, r)}).`],
      ], { small: true, textCols: [1], id: 'g02-calc-trazabilidad' })),
      avisoCream(`Cualquier dato que la lectura automática no haya podido encontrar se deja marcado para captura ` +
        `manual -- nunca se inventa un valor. Ver "Qué hace falta" (sección ${refSeccion(21, r)}) si algo del recibo no se detectó solo.`),
    );
  } else {
    bloqueMapa.push(avisoCream('Este proyecto se capturó 100% a mano (sin leer ningún PDF/foto) -- todos los datos de la tabla de arriba se escribieron directamente.'));
  }
  art.append(bloqueCalculo(2, bloqueMapa, r));
  return art;
}

// `ocultar`: opcional ({ oculto, onToggle }) -- pedido explicito del usuario,
// 2026-11-10: "en la seccion 18 tambien poner apagado de cada renglon", mismo patron
// reversible ya usado en tabla() (botonOcultarColFila) pero aplicado a esta grilla de
// archivos adjuntos, que no es una <table> real. Nunca se quita del DOM -- solo se
// atenua (clase fila-oculta-tabla, reusa el mismo CSS de las filas de tabla ocultas)
// con su propio boton para reactivarla.
function filaArchivo(a, ocultar = null) {
  const esImagen = (a.tipo || '').startsWith('image/');
  const esPdf = (a.tipo || '').includes('pdf');
  const fila = el('div', 'documento-adjunto' + (esPdf ? ' documento-adjunto-conpdf' : '') + (ocultar && ocultar.oculto ? ' fila-oculta-tabla' : ''));
  if (esImagen) {
    const img = document.createElement('img');
    img.src = a.url; img.alt = a.nombre; img.className = 'documento-adjunto-img';
    fila.append(img);
  } else if (esPdf) {
    // Previsualizacion inline del PDF -- antes solo se veia un link, el usuario tenia
    // que abrirlo en otra pestana para ver de que se trataba. El navegador renderiza
    // el PDF solo dentro del iframe (visor nativo de Chrome), sin libreria extra.
    const frame = document.createElement('iframe');
    frame.src = a.url; frame.title = a.nombre; frame.className = 'documento-adjunto-pdf';
    fila.append(frame);
  }
  const link = document.createElement('a');
  link.href = a.url; link.target = '_blank'; link.rel = 'noopener';
  link.textContent = (esImagen ? '🖼 ' : '📄 ') + a.nombre + (esPdf ? ' (abrir completo)' : '');
  fila.append(link);
  // Boton de guardar/descargar -- este documento (recibo original / verificacion en
  // sitio) NUNCA sale incluido en el PDF de la cotizacion que genera "Cotizacion
  // completa" (propuesta.js no tiene paginas para estas secciones, ver ESTADO.md) --
  // sin este boton, la unica forma de quedarse con el archivo era el link de "abrir
  // completo", que solo navega/previsualiza, no fuerza una descarga real. Se arma con
  // fetch+blob (no solo el atributo download en el <a>) porque el archivo vive en otro
  // origen (Supabase Storage) y los navegadores suelen ignorar "download" en links
  // cross-origin y solo navegan en vez de descargar.
  const btnDescargar = document.createElement('button');
  btnDescargar.type = 'button';
  btnDescargar.className = 'btn-link';
  btnDescargar.textContent = '💾 Guardar / descargar';
  btnDescargar.title = 'Descargar este archivo a tu dispositivo';
  btnDescargar.addEventListener('click', async () => {
    const textoOriginal = btnDescargar.textContent;
    btnDescargar.disabled = true;
    btnDescargar.textContent = 'Descargando…';
    try {
      const resp = await fetch(a.url);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const tmp = document.createElement('a');
      tmp.href = blobUrl; tmp.download = a.nombre || 'documento';
      document.body.append(tmp);
      tmp.click();
      tmp.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('No se pudo descargar el archivo:', err);
      alert('No se pudo descargar el archivo directamente. Usa el link "' +
        (esImagen ? '🖼' : '📄 (abrir completo)') + '" y guárdalo manualmente desde ahí.');
    } finally {
      btnDescargar.disabled = false;
      btnDescargar.textContent = textoOriginal;
    }
  });
  fila.append(btnDescargar);
  if (ocultar) fila.append(botonOcultarColFila(ocultar.oculto, ocultar.onToggle));
  return fila;
}

// ---------- 22: documento recibo original ----------
// OJO: el nombre de esta funcion (s22) es historico -- por reordenamiento para que la
// narrativa sea coherente (resumen -> calculo -> verificacion en sitio -> comparativo
// -> administrativo), esta seccion ahora se RENDERIZA como la 17, no la 22. Ver
// RENDERERS/TITULOS_SECCIONES al final del archivo para el mapeo real posicion->funcion.
function s22(r, _leido, onToggle) {
  const art = crearSeccion(17, 'Documento: recibo original de CFE', 'El recibo tal como se adjuntó, sin ningún dato extraído ni modificado.', r, onToggle);
  const recibo = r.archivosRecibo || [];
  if (recibo.length) {
    const grid = el('div', 'documentos-grid');
    recibo.forEach(a => grid.append(filaArchivo(a)));
    art.append(grid);
    // Corrección 5b (encargo 2026-11-19, "7 correcciones de salida"): este aviso
    // afirma que el documento SE ADJUNTA -- antes se imprimia SIEMPRE, incluso en la
    // rama de arriba (sin ningun archivo), asi que un PDF real (Colegio Puebla, PDBT,
    // 221890413427) salia con la pagina en "Pendiente" (el badge/parrafo honesto de
    // abajo) seguida de este mismo texto afirmando lo contrario. Movido aqui, dentro
    // del SI hay archivo -- la rama sin archivo ya tiene su propio aviso honesto, sin
    // este.
    art.append(avisoCream(`Este documento se adjunta tal cual, para que el cliente pueda verificar contra su propio ` +
      `recibo cualquier dato usado en el estudio (ver sección ${refSeccion(2, r)} para de dónde salió cada dato).`));
  } else {
    art.append(badgeEstado('pendiente'));
    // Pedido explicito del usuario, 2026-11-19 ("no quiero instrucciones de como usar
    // el analizador... solo lo que tenga que ver con el analisis del servicio"): este
    // parrafo SI llega al cliente real (seccionTieneDatos(17,r) siempre es true, a
    // diferencia de 18/19/20 -- ver esa funcion mas abajo), asi que no puede traer
    // instrucciones de uso de la app ("abre este proyecto, sube el PDF... arriba, en
    // la captura de datos") -- solo el estado, relevante al análisis mismo.
    art.append(p('Aún no se adjuntó el recibo original a este análisis.'));
  }
  return art;
}

// ---------- 23: documento verificacion en sitio ----------
// Renumerada: se renderiza como 18 (ver nota en s22 arriba).
const ID_DOCUMENTOS_VERIFICACION = 'g18-documentos-verificacion';

function s23(r, _leido, onToggle) {
  const art = crearSeccion(18, 'Documento: verificación en sitio', 'El documento de verificación en campo (gobierno u otro emisor), tal como se adjuntó.', r, onToggle);
  const verif = r.archivosVerificacion || [];
  if (verif.length) {
    art.append(p(`Documento de verificación en campo, adjuntado tal cual -- no se extrajo ningún dato de él ` +
      `automáticamente; lo que sí se usa para calcular es el número de paneles que se haya capturado a mano en ` +
      `"Condiciones del inmueble" (ver sección ${refSeccion(19, r)}).`));
    const grid = el('div', 'documentos-grid');
    // Apagado por renglon (cada archivo adjunto) -- pedido explicito del usuario,
    // 2026-11-10. Mismo mecanismo generico ya usado para filas de tabla
    // (_filasOcultasActual/_onToggleFilaActual, ver tabla() arriba) -- esta grilla no
    // es una <table> real, pero el store es solo un mapa id->indices, no le importa.
    const ocultos = new Set(_filasOcultasActual[ID_DOCUMENTOS_VERIFICACION] || []);
    verif.forEach((a, i) => {
      const oculto = ocultos.has(i);
      grid.append(filaArchivo(a, { oculto, onToggle: () => _onToggleFilaActual(ID_DOCUMENTOS_VERIFICACION, i, oculto) }));
    });
    art.append(grid);
    if (ocultos.size) {
      art.append(el('p', 'nota nota-admin-oculto', `🚫 ${ocultos.size} archivo(s) oculto(s) de este documento -- no se incluirán en el PDF ni en lo que vería el cliente, atenuados aquí solo como referencia.`));
    }
  } else {
    art.append(badgeEstado('pendiente'));
    // Mismo criterio que s22 arriba -- sin instrucciones de uso de la app. Esta en
    // particular nunca llega al cliente de todos modos (seccionTieneDatos(18,r) exige
    // el archivo, asi que sin el la seccion completa queda marcada 'seccion-apagada' y
    // se filtra antes de exportar), pero se limpia igual por consistencia.
    art.append(p('Aún no se adjuntó el documento de "Verificación en sitio" a este análisis.'));
  }
  return art;
}

// ---------- 24: proyecto segun la verificacion en sitio ----------
// Mismo formato que la seccion 1 ("Su proyecto, explicado en una pagina") pero con el
// numero de paneles que propone el documento de verificacion en campo en vez del
// calculado por el consumo del recibo -- pedido explicito del usuario, para poder
// presentarle al cliente una pagina-resumen de CADA escenario por separado, no solo
// mezclados en una tabla comparativa.
// Renumerada: se renderiza como 19 (ver nota en s22 arriba).
function s24(r, _leido, onToggle) {
  const art = crearSeccion(19, 'Su proyecto según la verificación en sitio', `El mismo resumen de la sección ${refSeccion(1, r)}, pero con los paneles que propone la verificación en campo.`, r, onToggle);
  const ev = r.escenarioVerificado;
  if (!ev) {
    art.append(badgeEstado('pendiente'));
    // Mismo criterio que s22/s23 arriba -- sin instrucciones de uso de la app. Tampoco
    // llega nunca al cliente (seccionTieneDatos(19,r) exige r.escenarioVerificado).
    art.append(p('Aún no se capturó cuántos paneles sugiere la verificación en campo para este inmueble.'));
    return art;
  }
  art.append(p(`${r.titular} · ${r.domicilio || 'domicilio por confirmar'}`));
  art.append(avisoCream(`Este escenario usa el número de paneles de la verificación en campo, NO el calculado por ` +
    `el consumo del recibo (ver sección ${refSeccion(1, r)} para ese otro escenario, y sección ${refSeccion(20, r)} para la comparación lado a lado).`));
  art.append(graficoToggle('g19-tarjetas-principales', 'Tarjetas: inversión, recuperación y ahorro año 1', tarjetas([
    [M(ev.investment), 'Lo que cuesta el sistema, IVA incluido'],
    [ev.payback ? `${ev.payback.toFixed(1)} años` : 'N/D', 'En cuánto tiempo se paga solo'],
    [M(ev.ahorroAnual), 'Lo que ahorraría en el primer año'],
  ])));
  art.append(graficoToggle('g19-tarjetas-sistema', 'Tarjetas: paneles, ahorro neto y % de ahorro', tarjetas([
    [`${ev.n} paneles`, `${r.moduloWp} W por módulo / ${ev.kwp.toFixed(2)} kWp`],
    [M(ev.ahorroAnual - ev.om1), 'Ahorro neto año 1, tras mantenimiento'],
    [PCT(ev.pctAhorro), 'Porcentaje de la factura que ahorraría'],
  ])));
  if (ev.van != null || ev.tir != null) {
    art.append(graficoToggle('g19-indicador-adicional', 'Tabla de indicadores adicionales (VAN, TIR)', tabla(['Indicador adicional', 'Valor'], [
      ['VAN (valor actual neto) al 10%', M(ev.van)],
      ['TIR (tasa interna de retorno)', ev.tir ? PCT(ev.tir) : 'No calculable'],
      ['Recuperación del flujo', ev.recuperacionAcumulada ? `${ev.recuperacionAcumulada.toFixed(1)} años` : 'No se recupera en 25 años'],
    ], { small: true, id: 'g19-indicador-adicional' })));
  }
  art.append(bloqueCalculo(19, [
    p(`Mismo recibo, mismo motor, solo cambia el número de paneles: este escenario usa el MISMO recibo de ` +
      `${r.titular} (sección ${refSeccion(2, r)} -- ${r.periodoKwh.toLocaleString('en-US')} kWh en ${r.periodoDias} días, tarifa ${r.tarifa}) ` +
      `y las mismas fórmulas de las secciones ${refSeccion(6, r)}, ${refSeccion(11, r)} y ${refSeccion(13, r)} -- la única diferencia es que aquí "n" (número de paneles) es ` +
      `el que propone la verificación en campo (${ev.n}), no el que calcula este estudio a partir del consumo (${r.n}, ver sección ${refSeccion(1, r)}).`),
    graficoToggle('g19-calc-formula', 'Tabla de fórmula del escenario verificado', tabla(['Variable', `Fórmula (igual que sección ${refSeccion(6, r)}/${refSeccion(11, r)}/${refSeccion(13, r)})`, `Sustitución con los ${ev.n} paneles de la verificación`], [
      ['Potencia nominal', 'n × W por módulo ÷ 1000', `${ev.n} × ${r.moduloWp} W ÷ 1000 = ${ev.kwp.toFixed(2)} kWp`],
      ['Inversión total', `Mismo presupuesto de materiales (sección ${refSeccion(12, r)}) recalculado para este "n", con IVA`, M(ev.investment)],
      ['Ahorro anual', `Mismo cálculo mes a mes de la sección ${refSeccion(10, r)} (mismo recibo), recalculado con la generación de este "n" de paneles`, M(ev.ahorroAnual)],
      ['Recuperación simple', 'Inversión ÷ ahorro NETO del año 1 (ahorro − mantenimiento)', `${M(ev.investment)} ÷ (${M(ev.ahorroAnual)} − ${M(ev.investment * 0.01)}) = ${ev.payback ? ev.payback.toFixed(2) : '—'} años`],
      ['VAN al 10% / TIR', `Mismo flujo a 25 años de la sección ${refSeccion(13, r)}/${refSeccion(14, r)}, recalculado con esta inversión y este ahorro`, `VAN ${M(ev.van)} / TIR ${ev.tir ? PCT(ev.tir) : 'no calculable'}`],
    ], { small: true, textCols: [1], id: 'g19-calc-formula' })),
    avisoCream(`El ahorro no necesariamente sube con más paneles: si el consumo real ya satura el piso de ahorro ` +
      `estructural de la tarifa (ver sección ${refSeccion(4, r)}), paneles de más no generan ahorro adicional, solo más inversión -- ` +
      `eso se ve claro en la sección ${refSeccion(20, r)}.`),
  ], r));
  return art;
}

// ---------- 25: comparativo calculado vs. verificacion en sitio ----------
// Renumerada: se renderiza como 20 (ver nota en s22 arriba).
function s25(r, _leido, onToggle) {
  const art = crearSeccion(20, 'Comparativo: calculado vs. verificación en sitio', '¿Qué tanto cambia el proyecto según cuál de los dos criterios se use?', r, onToggle);
  const ev = r.escenarioVerificado;
  if (!ev) {
    art.append(badgeEstado('pendiente'));
    art.append(p(`Aún no se capturó cuántos paneles sugiere la verificación en campo -- ver sección ${refSeccion(19, r)} para cómo ` +
      `capturarlo.`));
    return art;
  }
  art.append(p(`Lo que este estudio calculó a partir del consumo real del recibo (${r.n} paneles) comparado con lo ` +
    `que propone el documento de verificación en campo (${ev.n} paneles) -- ambos escenarios usan el mismo recibo, ` +
    'la misma tarifa y los mismos costos, solo cambia el número de paneles.'));
  art.append(textoEditable('h5', null, `Propuesta de la verificación en campo (sección ${refSeccion(19, r)})`));
  art.append(graficoToggle('g20-tarjetas-verificado', 'Tarjetas: resumen según la verificación en sitio', tarjetas([
    [M(ev.investment), 'Inversión estimada, IVA incluido'],
    [`${ev.n} paneles`, `${r.moduloWp} W por módulo / ${ev.kwp.toFixed(2)} kWp`],
    [M(ev.ahorroAnual), 'Ahorro estimado de factura, año 1'],
    [ev.payback ? `${ev.payback.toFixed(1)} años` : 'N/D', 'Recuperación simple estimada'],
    [PCT(ev.pctAhorro), 'Ahorro anual de factura estimado'],
  ])));
  art.append(textoEditable('h5', null, `Calculado por este estudio (sección ${refSeccion(1, r)})`));
  art.append(graficoToggle('g20-tarjetas-calculado', 'Tarjetas: resumen calculado por este estudio', tarjetas([
    [M(r.investment), 'Inversión estimada, IVA incluido'],
    [`${r.n} paneles`, `${r.moduloWp} W por módulo / ${r.kwp.toFixed(2)} kWp`],
    [M(r.ahorroAnual), 'Ahorro estimado de factura, año 1'],
    [r.payback ? `${r.payback.toFixed(1)} años` : 'N/D', 'Recuperación simple estimada'],
    [PCT(r.pctAhorro), 'Ahorro anual de factura estimado'],
  ])));
  const dif = ev.diferenciaPaneles;
  // Conclusion (pedido explicito del usuario, 2026-11-10: "haz la conclusion con el
  // calculo bien de los dos resumenes anteriores ... ya que no cuadran"). Antes solo
  // decia "cambia la inversion en $X y el ahorro en $Y" en valor absoluto (sin decir
  // cual escenario cuesta/ahorra mas) y sin explicar por que 12 paneles mas casi no
  // suben el ahorro. Ahora repite las cifras EXACTAS de las dos tarjetas de arriba y
  // saca las diferencias de ahi mismo. Id ESTABLE nuevo ('s20-conclusion') para que un
  // override/machote viejo con cifras congeladas de OTRO recibo (el texto anterior
  // vivia en s20-t3) ya no tape el calculo de este recibo; siguienteTextoId() se sigue
  // consumiendo para no desfasar s20-t4/s20-t5 (ediciones ya guardadas).
  siguienteTextoId();
  // difInv/difAh: calculados con diferenciaRedondeada()/diferenciaAhorro (ya
  // redondeado en resultado.js) -- Parte 4 del encargo "Arreglar la conclusión
  // vieja..." (2026-11-20), misma regla que la tabla comparativa de la sección 1:
  // la diferencia se saca de los valores YA REDONDEADOS, nunca de los crudos.
  const difInv = diferenciaRedondeada(ev.investment, r.investment, 2);
  const difAh = ev.diferenciaAhorro;
  const masMenos = (x) => (x > 0 ? 'más' : 'menos');
  const pb = (x) => (x ? `${x.toFixed(1)} años` : 'N/D');
  let conclusion;
  if (dif === 0) {
    conclusion = 'Conclusión: el número de paneles calculado por el consumo real coincide con lo que sugirió la verificación en campo -- ambos escenarios salen iguales.';
  } else {
    conclusion = `Conclusión: con los ${ev.n} paneles de la verificación en campo (${ev.kwp.toFixed(2)} kWp) la inversión sería de ${M(ev.investment)}, ` +
      `contra ${M(r.investment)} con los ${r.n} paneles calculados por este estudio (${r.kwp.toFixed(2)} kWp): ${M(Math.abs(difInv))} ${masMenos(difInv)}. ` +
      `El ahorro de factura del año 1 sería de ${M(ev.ahorroAnual)} (${PCT(ev.pctAhorro)} de la factura) contra ${M(r.ahorroAnual)} (${PCT(r.pctAhorro)}): ` +
      `${M(Math.abs(difAh))} ${masMenos(difAh)} al año. La recuperación simple pasaría de ${pb(r.payback)} a ${pb(ev.payback)}.`;
    if (dif > 0 && difInv > 0) {
      const anosExtra = difAh > 0 ? difInv / difAh : null;
      conclusion += ` Los ${dif} paneles adicionales cuestan ${M(difInv)} y solo agregan ${M(Math.max(difAh, 0))} de ahorro al año` +
        (anosExtra ? ` (se pagarían solos en ${anosExtra.toFixed(1)} años)` : ' (no se pagarían solos)') +
        `: con los ${r.n} paneles calculados el ahorro ya está cerca de su máximo posible para este recibo, porque lo que queda por pagar ` +
        // Hallazgo real de la auditoria metodologica de 2026-11-14: esta frase decia
        // "ningun panel reduce" como si fuera una ley fisica universal -- la razon real
        // (ver seccion 4) es una decision METODOLOGICA prudente (no se acredita ahorro de
        // demanda sin medir la demanda real despues de instalar, criterio CRE RES/142/2017
        // Anexo I), no una imposibilidad fisica. Se reformula para que coincida con el
        // mismo matiz que ya tenia la seccion 4, sin perder la referencia cruzada.
        `es sobre todo la parte que este estudio NO acredita como reducible con paneles bajo su criterio prudente ` +
        `(cargos fijos/por demanda y alumbrado público -- ver sección ${refSeccion(4, r)} para la razón metodológica).`;
    }
    conclusion += ' La verificación en campo suele basarse en el espacio disponible observado en sitio, no necesariamente en el consumo exacto -- ' +
      'conviene presentarle al cliente las dos referencias antes de decidir el tamaño final.';
  }
  art.append(parrafoCalculado('p', null, conclusion));
  art.append(bloqueCalculo(20, [
    graficoToggle('g20-calc-formula', 'Tabla de fórmula de la diferencia', tabla(['Variable', 'Fórmula', 'Sustitución'], [
      ['Diferencia de paneles', 'Paneles verificación − paneles calculados', `${ev.n} − ${r.n} = ${dif > 0 ? '+' : ''}${dif}`],
      ['Diferencia de inversión', 'Inversión verificación − inversión calculada', `${M(ev.investment)} − ${M(r.investment)} = ${M(difInv)}`],
      ['Diferencia de ahorro anual', 'Ahorro verificación − ahorro calculado', `${M(ev.ahorroAnual)} − ${M(r.ahorroAnual)} = ${M(ev.diferenciaAhorro)}`],
    ], { small: true, textCols: [1], id: 'g20-calc-formula' })),
  ], r));
  art.append(avisoCream('Ambos escenarios se calcularon con el mismo motor (mismo recibo, misma tarifa, mismos ' +
    'costos de materiales) -- solo cambia el número de paneles. No implica que ambos tamaños quepan físicamente en ' +
    'el espacio disponible; eso depende de la medición real en sitio.'));
  return art;
}

// ---------- 03: como se forma el pago ----------
function s03(r, _leido, onToggle) {
  const art = crearSeccion(3, 'Cómo se forma lo que paga a CFE', '¿En qué conceptos se divide el recibo?', r, onToggle);
  const filas = [];
  for (const k of ['suministro', 'distribucion', 'transmision', 'cenace', 'energia', 'energia_base',
                    'energia_intermedia', 'energia_punta', 'capacidad', 'scnmem']) {
    if (k in r.cargos) filas.push([listaConceptos([k]), M(r.cargos[k])]);
  }
  const fd = r.facturaDetalle;
  filas.push(['Suma de componentes', M(fd.base)]);
  // Pedido explicito del usuario, 2026-11-10: "agregale el iva a la suma de
  // componentes" -- esta tabla solo mostraba el desglose crudo del recibo (sin BT/
  // bonificacion/DAP/IVA, eso vive en el paso a paso de bloqueCalculo mas abajo), asi
  // que la "Suma de componentes" se veia mas chica que el total real que paga el
  // cliente, sin explicar por que.
  // BUG REAL encontrado por el usuario, 2026-11-19 (prueba 1 del machote GDMTH, caso
  // Antiguo Edificio de Finanzas): el IVA se calculaba directo sobre la suma cruda
  // (`suma * 0.16`), ignorando que el recibo real aplica bonificacion/recargo por
  // factor de potencia y el 2% de baja tension ANTES del IVA -- la tabla no empataba
  // con "Servicio con IVA" de la seccion 2 cuando el recibo trae cualquiera de esas 3
  // lineas ($147,054.09 calculado aqui vs $143,377.74 real del recibo, una diferencia
  // de $3,676.35 a la vista del cliente). Ahora se imprimen las mismas lineas que ya
  // calcula el motor (r.facturaDetalle.bt/bonus/recargo, ver construirInvoice en
  // motor.js) antes del IVA, y el IVA se calcula sobre fd.subtotal (el mismo numero
  // que ya usa el recibo real) en vez de reconstruir la aritmetica aqui.
  const huboAjustePrevioIva = !!(r.btPct || r.fpBonusPct || r.recargoFpPct);
  if (r.btPct) filas.push(['+ 2% de baja tensión', M(fd.bt)]);
  if (r.fpBonusPct) filas.push(['− Bonificación por factor de potencia', '−' + M(fd.bonus)]);
  if (r.recargoFpPct) filas.push(['+ Recargo por factor de potencia', '+' + M(fd.recargo)]);
  if (huboAjustePrevioIva) filas.push(['Subtotal', M(fd.subtotal)]);
  filas.push(['+ IVA (16%)', M(fd.iva)]);
  filas.push(['Facturación del período (servicio con IVA, sin DAP)', M(r.facturacionPeriodo)]);
  art.append(graficoToggle('g03-cargos', 'Tabla de componentes del recibo', tabla(['Componente del recibo', 'Importe'], filas, { id: 'g03-cargos' })));
  art.append(p('En palabras simples: "Suministro" es lo que cuesta que CFE le dé servicio, sin importar cuánto ' +
    'consuma. "Distribución" y "Transmisión" son el costo de llevar la electricidad desde la planta hasta su ' +
    'medidor. "CENACE" y "SCnMEM" son cargos que CFE traslada tal cual del operador del sistema eléctrico ' +
    'nacional — no los decide CFE libremente. "Energía" y "Capacidad" son lo que cuesta generar y tener ' +
    'disponible la electricidad que usa.' + aclaracionPalabrasSimplesPdbt(r)));
  art.append(p('Para valorar el ahorro no se multiplica toda la producción solar por el precio medio de la ' +
    'factura: cada uno de estos cargos tiene su propia regla, explicada en la sección siguiente.'));
  if (r.tarifa === 'GDBT') {
    art.append(avisoCream('Tarifa GDBT sin validar contra un recibo real: la fórmula usa el mismo motor que ' +
      'GDMTO/GDMTH (probado y verificado con varios recibos reales de esas tarifas), pero a diferencia de ellas, ' +
      'GDBT no se ha confirmado todavía contra un recibo real de un cliente con esta tarifa específica. Revisar a ' +
      'mano el desglose de este recibo antes de confiar en el resultado.'));
  }
  art.append(bloqueCalculo(3, r.esDomestica ? calculoReciboDomestico(r) : calculoReciboConDemanda(r), r));
  return art;
}

// Tarifas con demanda contratada o PDBT (GDMTO/GDMTH/GDBT/PDBT): cargo fijo por día +
// tarifa por kWh, igual formula en motor.js/construirInvoice -- ver esa funcion para
// el porque exacto de cada paso.
function calculoReciboConDemanda(r) {
  const esGdmth = r.tarifa === 'GDMTH';
  const noReducibleEsFijo = esGdmth
    ? r.meta.noReducibles.filter(k => k !== 'energia_punta')
    : r.meta.noReducibles;
  // fd = el desglose REAL ya calculado por el motor (invoice(), ver resultado.js) -- se usa
  // directo en vez de que esta vista reconstruya la aritmetica por su cuenta, para que el
  // paso a paso mostrado sea GARANTIZADAMENTE el mismo numero que ya se cobra. Pedido del
  // usuario, 2026-11-01 (repetido varias veces): el bloque "como se calculo" no era claro
  // -- antes mezclaba la formula, la lista de conceptos y la sustitucion numerica en una
  // sola frase densa por renglon. Rediseño: una frase de resumen en pesos reales primero,
  // despues una tabla de pasos con UNA operacion y UN resultado por fila.
  const fd = r.facturaDetalle;
  const cargoFijoMonto = r.meta.monthlyFixed * r.periodoDias;
  const cargoVariableMonto = r.meta.energyRate * r.periodoKwh;
  const pasos = [
    ['1', `Cargo fijo (${listaConceptos(noReducibleEsFijo)}${esGdmth ? ' + Energía Punta' : ''})`,
      `${M(r.meta.monthlyFixed)}/día × ${r.periodoDias} días`, M(cargoFijoMonto)],
    ['2', `Cargo por consumo (${listaConceptos(r.meta.reducibles)})`,
      `${r.meta.energyRate.toFixed(4)} $/kWh × ${r.periodoKwh.toLocaleString('en-US')} kWh`, M(cargoVariableMonto)],
    ['3', 'Cargo base del período', 'Paso 1 + Paso 2', M(fd.base)],
  ];
  // clavesPasos: una clave ESTABLE por cada fila de `pasos` (ver idsFilas en tabla()) --
  // las filas de BT/bonificación/recargo son condicionales (dependen del recibo de cada
  // cliente), asi que sin esto una celda editada aqui se desfasaria entre clientes.
  const clavesPasos = ['fijo', 'variable', 'base'];
  if (r.btPct) { pasos.push([String(pasos.length + 1), '+ 2% de baja tensión', `${PCT(r.btPct)} × ${M(fd.base)}`, M(fd.bt)]); clavesPasos.push('bt'); }
  if (r.fpBonusPct) { pasos.push([String(pasos.length + 1), '− Bonificación por factor de potencia', `${PCT(r.fpBonusPct)} × (cargo base + BT)`, '−' + M(fd.bonus)]); clavesPasos.push('fpBonus'); }
  if (r.recargoFpPct) { pasos.push([String(pasos.length + 1), '+ Recargo por factor de potencia (FP bajo)', `${PCT(r.recargoFpPct)} × (cargo base + BT)`, '+' + M(fd.recargo)]); clavesPasos.push('fpRecargo'); }
  pasos.push([String(pasos.length + 1), 'Subtotal (antes de IVA)', 'Suma de los pasos anteriores', M(fd.subtotal)]); clavesPasos.push('subtotal');
  pasos.push([String(pasos.length + 1), '+ IVA (16%)', `16% × ${M(fd.subtotal)}`, M(fd.iva)]); clavesPasos.push('iva');
  pasos.push([String(pasos.length + 1), '+ DAP (alumbrado público, lo cobra el municipio, no CFE)', 'Importe fijo de este período', M(fd.dap)]); clavesPasos.push('dap');
  pasos.push(['=', 'TOTAL de este período', '', M(fd.total)]); clavesPasos.push('total');
  return [
    p(`En resumen: de los ${M(fd.total)} que paga por este período, ${M(cargoFijoMonto)} son cargo FIJO ` +
      `(no cambian sin importar cuántos paneles se instalen) y ${M(cargoVariableMonto)} dependen del CONSUMO ` +
      `(esta es la parte que sí se puede sustituir con energía solar). El resto de la tabla de abajo son ajustes ` +
      `(baja tensión, bonificación, IVA, DAP) sobre esos dos montos.`),
    ...(esGdmth ? [
      // Id FIJO -- mismo motivo que los demas: este parrafo (y el avisoCream de abajo)
      // solo se crean para tarifa GDMTH, asi que sin id fijo los parrafos de abajo
      // ("Asi se arma, paso a paso...", etc.) se desfasarian entre un cliente GDMTH y
      // uno GDMTO/GDBT/PDBT (todos pasan por esta misma funcion).
      campoEditableConId('p', null, 'Esta tarifa (GDMTH) factura la Energía en 3 franjas horarias con su propio precio cada una, impresas tal ' +
        'cual en el recibo como "Generación Base/Intermedia/Punta" — no es un solo precio por kWh:', 's3-gdmth-intro'),
      // textCols: col4 ("Ahorro máximo") solo se agrega cuando coberturaCompleta --
      // filaAhorroConcepto() (linea ~79) regresa un MONTO normalmente ("$X (100%)"),
      // pero cuando la cobertura ya es 100% regresa una ORACION explicativa completa
      // ("Igual que a la izquierda -- ..."), nunca ambas cosas en el mismo render (la
      // cobertura es una propiedad de TODO el resultado r, no de cada fila/concepto).
      // Bug real reportado por el usuario, 2026-11-05 continuacion 12: esta columna
      // estaba bloqueada SIEMPRE, perdiendo la oportunidad de editar esa oracion
      // cuando si es texto. Col3 ("Ahorro con el sistema propuesto") nunca es oracion
      // -- se queda protegida siempre.
      graficoToggle('g03-calc-franjas', 'Tabla de franjas horarias (GDMTH)', tabla(['Franja horaria', 'Importe en este recibo', '¿Baja con los paneles? ¿Cómo/por qué?', 'Ahorro con el sistema propuesto', 'Ahorro máximo (paneles ilimitados)'], [
        ['Base', M(r.cargos.energia_base || 0), `Sí — ${razonSiReducible('energia_base', r)}`,
          ...filaAhorroConcepto(true, r.cargos.energia_base || 0, r)],
        ['Intermedia', M(r.cargos.energia_intermedia || 0), `Sí — ${razonSiReducible('energia_intermedia', r)}`,
          ...filaAhorroConcepto(true, r.cargos.energia_intermedia || 0, r)],
        ['Punta', M(r.cargos.energia_punta || 0), `No — ${razonNoReducible('energia_punta')}`,
          ...filaAhorroConcepto(false, r.cargos.energia_punta || 0, r)],
      ], { small: true, textCols: coberturaRealizadaPct(r) >= 1 ? [2, 4] : [2], id: 'g03-calc-franjas' })),
      campoEditableConId('div', 'aviso-cream', 'Importante y específico de GDMTH: "Energía Punta" se agrupa en el Paso 1 (cargo fijo) de la tabla ' +
        'de abajo, pero NO es porque sea un cargo fijo como Suministro/Distribución/Capacidad — sí depende de ' +
        'cuánto consume. La razón real es de horario: los paneles solares generan con luz de sol, y la franja ' +
        '"Punta" de CFE normalmente cae en la tarde/noche cuando ya no hay generación solar, así que esa parte de ' +
        'la factura no se puede sustituir con energía propia -- por eso se agrupa con lo que no baja, no por ser fijo.', 's3-gdmth-aviso'),
    ] : []),
    p('Así se arma, paso a paso, el total exacto de este período (los mismos números que ya calculó este estudio, no una reconstrucción aparte):'),
    graficoToggle('g03-calc-pasos', 'Tabla de pasos del cálculo del recibo', tabla(['Paso', 'Qué incluye', 'Operación', 'Resultado'], pasos, { small: true, textCols: [1, 2], id: 'g03-calc-pasos', idsFilas: clavesPasos })),
    avisoCream(`Fórmula base según el Acuerdo de la Comisión Nacional de Energía para tarifas finales de ` +
      `suministro básico (apartados 3.1.2, 5.1, 5.2 y 5.5): "cargo fijo por los días del período" + "tarifa por ` +
      `kWh × energía neta consumida", antes de BT/bonificación/IVA/DAP. El DAP es un cobro municipal aparte, no de ` +
      `CFE -- fundamento legal y por qué nunca baja con los paneles en la sección ${refSeccion(16, r)}.`),
  ];
}

// Tarifas domesticas 01/DAC: volumetrica por escalones (01) o precio unico (DAC), SIN
// cargo de demanda -- ver construirInvoiceDomestica() en motor.js. 01 tiene 3 tramos
// (Basico/Intermedio/Excedente); DAC es un solo tramo con limite null (mismo motor,
// un solo renglon).
function calculoReciboDomestico(r) {
  const esc = r.escalones || [];
  const tieneTramos = esc.length > 1;
  const rateProm = r.periodoKwh ? r.cargos.energia / r.periodoKwh : 0;
  const filasEsc = esc.map(([limite, tarifa], i) => [
    tieneTramos ? (i === 0 ? 'Básico' : i === 1 ? 'Intermedio' : 'Excedente') : 'Precio único',
    limite == null ? 'Resto del consumo' : `Primeros ${limite} kWh de este tramo`,
    `${Number(tarifa).toFixed(4)} $/kWh`,
  ]);
  // fd = el desglose REAL ya calculado por el motor (mismo patron que
  // calculoReciboConDemanda arriba) -- el total de este paso a paso es garantizadamente el
  // mismo numero ya cobrado, no una reconstruccion aparte.
  const fd = r.facturaDetalle;
  // Bug real encontrado en auditoria, 2026-11-10: fd.base = energiaMonto + cargoFijo
  // (ver invoice() en motor.js, tarifa domestica) -- el Paso 1 mostraba M(fd.base)
  // etiquetado SOLO como "Cargo de energia", escondiendo el cargo fijo capturable
  // (inputs d_cargoFijo/d_dap desde 2026-11-06) cuando el cliente SI lo trae en su
  // recibo. El TOTAL cobrado (fd.total) siempre fue correcto -- solo el desglose
  // paso a paso no reflejaba fielmente de que se compone fd.base.
  const tieneCargoFijo = Math.abs(fd.cargoFijo || 0) > 1e-9;
  const montoSoloEnergia = R(fd.base - (fd.cargoFijo || 0));
  const pasos = [
    ['1', `Cargo de energía (${tieneTramos ? 'suma de los 3 tramos' : 'precio único'})`,
      tieneTramos ? 'Suma de lo que corresponde a cada tramo' : `${r.periodoKwh.toLocaleString('en-US')} kWh × ${rateProm.toFixed(4)} $/kWh`, M(montoSoloEnergia)],
    ...(tieneCargoFijo ? [['1b', 'Cargo fijo de CFE del período', 'Importe fijo capturado para este período (distinto del DAP, que lo cobra el municipio)', M(fd.cargoFijo)]] : []),
    ['2', 'Subtotal (antes de IVA)', tieneCargoFijo ? 'Cargo de energía + cargo fijo' : 'Igual al Paso 1 -- esta tarifa no tiene cargo fijo de demanda', M(fd.subtotal)],
    ['3', '+ IVA (16%)', `16% × ${M(fd.subtotal)}`, M(fd.iva)],
    ['4', '+ DAP (alumbrado público, lo cobra el municipio, no CFE)', 'Importe fijo de este período', M(fd.dap)],
    ['=', 'TOTAL de este período', '', M(fd.total)],
  ];
  // clavesPasos: ver nota de arriba en calculoReciboConDemanda -- "1b" (cargo fijo) es
  // condicional (tieneCargoFijo), asi que las filas de abajo se desfasarian sin esto.
  const clavesPasos = ['energia', ...(tieneCargoFijo ? ['cargoFijo'] : []), 'subtotal', 'iva', 'dap', 'total'];
  return [
    p(`En resumen: de los ${M(fd.total)} que paga por este período, prácticamente todo (${M(fd.base)}) depende ` +
      `del consumo (kWh) -- a diferencia de GDMTO/GDMTH/GDBT, esta tarifa NO tiene ningún cargo fijo de demanda, ` +
      `así que casi todo lo que paga sí se puede sustituir con energía solar.`),
    p(tieneTramos
      ? 'Cada tramo de consumo (Básico, Intermedio, Excedente) tiene su propio precio por kWh, impreso en el ' +
        'propio recibo -- se cobra el consumo que cae en cada tramo al precio de ese tramo, no todo el consumo al ' +
        'precio del tramo más alto:'
      : 'Esta tarifa usa un único precio por kWh para todo el consumo del período, sin tramos ni cargo fijo de demanda:'),
    graficoToggle('g03-calc-tramos', 'Tabla de tramos de consumo', tabla(['Tramo', 'Alcance', 'Precio'], filasEsc, { small: true, textCols: [1], id: 'g03-calc-tramos' })),
    p('Así se arma, paso a paso, el total exacto de este período:'),
    graficoToggle('g03-calc-pasos', 'Tabla de pasos del cálculo del recibo', tabla(['Paso', 'Qué incluye', 'Operación', 'Resultado'], pasos, { small: true, textCols: [1, 2], id: 'g03-calc-pasos', idsFilas: clavesPasos })),
    avisoCream(`A diferencia de GDMTO/GDMTH/GDBT, aquí NO hay cargo de demanda contratada: prácticamente todo el ` +
      `consumo que se cubra con energía solar se refleja en el ahorro -- ver sección ${refSeccion(4, r)}.`),
  ];
}

// ---------- 04: que cargos pueden disminuir ----------
function s04(r, leido, onToggle) {
  const art = crearSeccion(4, 'Qué cargos pueden disminuir', '¿Cuánto de la factura SÍ baja con paneles solares, y cuánto no?', r, onToggle);
  // razon: SIEMPRE calculado desde r.tarifa/r.meta de ESTE estudio (razonCargosPuedenDisminuir,
  // tarifaDoctrina.js) -- nunca un texto heredado de un machote o de otra tarifa. Fuente
  // compartida con propuesta.js/resumen.js (Parte C.1 del encargo 2026-11-19: el documento
  // de la Cotización 40, COBAEB Plantel 26/PDBT, decía "Tarifa GDMTO" con doctrina de
  // demanda que no le correspondía a ese recibo).
  const razon = razonCargosPuedenDisminuir(r);
  // Etiqueta solo con respaldo (auditoria ID 22, 2026-12): "Comprobado" unicamente si el recibo
  // se leyo o se adjunto; capturado a mano sin documento es un criterio de la doctrina tarifaria.
  art.append(badgeEstado(tieneRespaldoRecibo(r, leido) ? 'comprobado' : 'supuesto'));
  art.append(p(`Tarifa ${r.tarifa}. ${razon}`));
  const montoReduc = r.meta.reducibles.reduce((s, k) => s + (r.cargos[k] || 0), 0);
  const montoNoReduc = r.meta.noReducibles.reduce((s, k) => s + (r.cargos[k] || 0), 0);
  art.append(graficoToggle('g04-reducibles', 'Gráfica de lo que sí baja vs. lo que no baja', barraHorizontal([
    [textoChico('Sí baja con los paneles'), montoReduc, 'var(--cfe-teal,#21798b)'],
    [textoChico('No baja con los paneles'), montoNoReduc, 'var(--cfe-navy,#163b4c)'],
  ])));
  art.append(p(`Lo que SÍ baja: ${listaConceptos(r.meta.reducibles)}. Lo que NO baja: ${listaConceptos(r.meta.noReducibles)}.`));
  // Prompt consolidado PDBT v2, 2026-11-24, cambio 3 (§4): "en PDBT el piso se expresa
  // por bimestre... en un PDBT de recibo mensual el Suministro bimestral es el doble
  // del mensual... y el DAP bimestral el doble del mensual" -- Tenencia (recibo
  // mensual, periodoDias=32) mostraba el piso MENSUAL ($235.91) en vez del BIMESTRAL
  // ($471.81), porque r.pisoPeriodo/pagoRecurrentePeriodo/ahorroMaxPeriodo siempre se
  // calculan sobre el periodo REAL del recibo (motor.js: pisoDeAhorro(periodoDias,...)),
  // nunca sobre el periodo DEL ESTUDIO (que en PDBT es siempre el bimestre, sin
  // importar el recibo -- 2026-11-24, cambio 3 v1). "Ni una cifra de cálculo" puede
  // cambiar (pedido explicito) -- r.pisoPeriodo etc. nunca se tocan; aqui solo se
  // duplican para ESTA presentacion, porque Suministro y DAP son lineales en dias
  // (duplicar dias duplica el importe exacto, confirmado contra el recibo real de
  // Tenencia: 2×$33.54×1.16 + 2×$197.00 = $471.81, exacto). pctMaxPeriodo no cambia
  // (es un cociente, el factor se cancela). parrafoCalculado() -- mismo motivo que el
  // fix anterior de hoy: un hecho calculado nunca debe heredarse de un machote/plantilla.
  const periodoDelReciboEsMensualForzadoABimestre = r.esBimestral && r.periodoDias && r.periodoDias < 45;
  const factorBimestral4 = periodoDelReciboEsMensualForzadoABimestre ? 2 : 1;
  const pisoMostrado4 = r.pisoPeriodo * factorBimestral4;
  const pagoMostrado4 = r.pagoRecurrentePeriodo * factorBimestral4;
  const ahorroMaxMostrado4 = r.ahorroMaxPeriodo * factorBimestral4;
  const unidadPeriodo4 = r.esBimestral ? 'bimestre' : 'mes';
  art.append(parrafoCalculado('p', null, `Por eso, aunque se instalaran más paneles de los que se necesitan, el pago de un ${unidadPeriodo4} no ` +
    `bajaría de ${M(pisoMostrado4)} (ya con IVA y DAP) frente a los ${M(pagoMostrado4)} actuales. El ` +
    `ahorro máximo posible en este recibo, sin importar cuántos paneles se instalen, es de ${M(ahorroMaxMostrado4)} ` +
    `por ${unidadPeriodo4} — un ${PCT(r.pctMaxPeriodo)}.`));
  // Id FIJO (mismo motivo que s1-aviso-precios, hoy mismo): el parrafo de piso de
  // arriba dejo de consumir siguienteTextoId() al pasar a parrafoCalculado(), asi que
  // este aviso se habria corrido de id sin esto.
  art.append(campoEditableConId('div', 'aviso-cream', 'No se prometen ahorros de demanda sin conocer la energía importada y la demanda después ' +
    'de instalar. Conservar su importe en el presupuesto es un criterio prudente, no afirmar que esos cargos sean fijos.', 's4-aviso-demanda'));
  // Tabla de franjas horarias, SOLO GDMTH -- bug real reportado por el usuario,
  // 2026-11-19 (prueba 1 del machote GDMTH, caso Antiguo Edificio de Finanzas): la
  // sección 4 explicaba la doctrina en texto pero le faltaba la tabla de franjas del
  // estudio-modelo del dueño (Base/Intermedia/Punta, con su ahorro por franja) --
  // visible siempre, no escondida dentro de "Cómo se calculó". Reusa exactamente las
  // mismas funciones (razonSiReducible/razonNoReducible/filaAhorroConcepto) que ya
  // arma la tabla equivalente de la sección 3 (g03-calc-franjas) -- mismo criterio,
  // id distinto porque son dos tablas separadas en el mismo documento.
  if (r.tarifa === 'GDMTH') {
    art.append(graficoToggle('g04-calc-franjas', 'Tabla de franjas horarias (GDMTH)', tabla(
      ['Franja', 'Importe en este recibo', '¿Baja con los paneles? ¿Cómo/por qué?', 'Ahorro con el sistema propuesto', 'Ahorro máximo (paneles ilimitados)'],
      [
        ['Base', M(r.cargos.energia_base || 0), `Sí — ${razonSiReducible('energia_base', r)}`,
          ...filaAhorroConcepto(true, r.cargos.energia_base || 0, r)],
        ['Intermedia', M(r.cargos.energia_intermedia || 0), `Sí — ${razonSiReducible('energia_intermedia', r)}`,
          ...filaAhorroConcepto(true, r.cargos.energia_intermedia || 0, r)],
        ['Punta', M(r.cargos.energia_punta || 0), `No — ${razonNoReducible('energia_punta')}`,
          ...filaAhorroConcepto(false, r.cargos.energia_punta || 0, r)],
      ],
      { small: true, textCols: coberturaRealizadaPct(r) >= 1 ? [2, 4] : [2], id: 'g04-calc-franjas' }
    )));
  }
  art.append(bloqueCalculo(4, r.esDomestica ? [
    p(`Esta tarifa (${r.tarifa}) es 100% volumétrica: no tiene cargo de demanda contratada ni ningún concepto ` +
      'que se facture por kW. Todo el cargo de energía se factura por kWh consumido (por tramos en la tarifa 01, ' +
      'a precio único en DAC), así que la energía solar sustituye kWh comprados a CFE prácticamente 1 a 1, sin el ' +
      'piso de cargos fijos de demanda que sí tienen GDMTO/GDMTH/GDBT.'),
    // textCols: col1 ("Clasificación", ej. "Sí baja") es etiqueta corta descriptiva, no
    // un monto -- bug real reportado por el usuario, 2026-11-05 continuacion 12, mismo
    // criterio que "29 días" (entrada anterior). col4 ("Ahorro máximo") solo se agrega
    // cuando coberturaCompleta -- ver nota igual en g03-calc-franjas arriba.
    // Fila "Cargo fijo de CFE" condicional (revisión integral 2026-11-25): r.meta.noReducibles
    // solo trae 'cargoFijo' cuando el recibo capturó un monto > 0 en ese campo (ver
    // resultado.js) -- si no, esta tarifa de verdad es 100% reducible y la tabla se queda
    // igual que siempre, con un solo renglón.
    graficoToggle('g04-calc-clasificacion', 'Tabla de clasificación de conceptos', tabla(['Concepto', 'Clasificación', 'Por qué', 'Ahorro con el sistema propuesto', 'Ahorro máximo (paneles ilimitados)'], [
      ['Energía (todos los tramos)', 'Sí baja', 'Se factura por kWh -- la energía solar sustituye kWh comprados a CFE.',
        ...filaAhorroConcepto(true, r.cargos.energia || 0, r)],
      ...((r.meta.noReducibles || []).includes('cargoFijo') ? [
        ['Cargo fijo de CFE', 'No baja', razonNoReducible('cargoFijo'), ...filaAhorroConcepto(false, r.cargos.cargoFijo || 0, r)],
      ] : []),
    ], { small: true, textCols: coberturaRealizadaPct(r) >= 1 ? [1, 2, 4] : [1, 2], id: 'g04-calc-clasificacion' })),
    avisoCream((r.meta.noReducibles || []).includes('cargoFijo')
      ? 'El piso que queda es el cargo fijo de CFE capturado para este recibo, más el IVA y el DAP -- ninguno de ' +
        'los tres depende del consumo, por eso no bajan aunque los paneles cubran el 100%.'
      : 'El único piso que queda es el IVA y el DAP, que no dependen del consumo -- por eso el % máximo de ' +
        'ahorro de una tarifa doméstica suele ser más alto que el de una tarifa con demanda contratada.'),
  ] : [
    // Criterio de clasificación: separado en 2 ramas EXCLUYENTES (tieneDemandaContratada
    // true/false) -- antes era un solo párrafo que SIEMPRE mencionaba "demanda contratada
    // (kW)" aunque este recibo no tuviera demanda, el defecto real de la Cotización 40.
    ...(r.meta.tieneDemandaContratada ? [
      p('Criterio de clasificación usado (freno de clasificación del motor de cálculo): se revisa la columna ' +
        '"$/kW" del propio recibo para Distribución y Capacidad -- como trae un importe mayor a $0.00, esos dos ' +
        'conceptos se facturan por demanda contratada (kW), no por consumo (kWh), y se marcan como "no reducibles": ' +
        'quedan fuera del cálculo de ahorro.'),
      p('Por qué no se acredita ahorro en los cargos de demanda aunque se instalen paneles: la medición neta ' +
        '(Metodología para la medición neta, Resolución RES/142/2017 de la CRE, Anexo I) compensa kWh de energía ' +
        'contra kWh consumidos, pero no modifica por sí sola el cargo por demanda contratada -- ese cargo depende ' +
        'de la potencia máxima que el inmueble le exige a la red, no de cuánta energía neta se le compra a CFE en ' +
        'el mes. Sin una medición de la demanda real después de instalar, no hay base para prometer que ese cargo baje.'),
    ] : [
      p('Criterio de clasificación usado (freno de clasificación del motor de cálculo): se revisa la columna ' +
        '"$/kW" del propio recibo para Distribución y Capacidad -- en este recibo aparece en $0.00, así que esos ' +
        'dos conceptos se facturan por consumo (kWh), no por potencia, y se marcan como "reducibles": entran al ' +
        'cálculo de ahorro igual que Energía.'),
      p('Por eso, en este recibo prácticamente todo el gasto depende del consumo -- el único cargo que se ' +
        'mantiene fijo sin importar cuántos paneles se instalen es el Suministro (y el DAP, que lo cobra el ' +
        'municipio, no CFE).'),
    ]),
    // Mismos 2 fixes que la rama domestica de arriba: col1 ("Clasificación") editable
    // siempre, col4 ("Ahorro máximo") editable solo cuando coberturaCompleta.
    graficoToggle('g04-calc-clasificacion', 'Tabla de clasificación de conceptos', tabla(['Concepto', 'Clasificación', 'Cómo se abate (o por qué no) con el SFV propuesto', 'Ahorro con el sistema propuesto', 'Ahorro máximo (paneles ilimitados)'], [
      ...r.meta.reducibles.map(k => [listaConceptos([k]), 'Sí baja', razonSiReducible(k, r),
        ...filaAhorroConcepto(true, r.cargos[k] || 0, r)]),
      ...r.meta.noReducibles.map(k => [listaConceptos([k]), 'No baja', razonNoReducible(k),
        ...filaAhorroConcepto(false, r.cargos[k] || 0, r)]),
      // idsFilas: la propia clave del concepto (ej. 'distribucion','capacidad') en vez
      // del indice -- que un concepto sea reducible o no, o que existan mas/menos
      // conceptos, varia por tarifa/recibo de cada cliente, y antes eso corria el
      // indice de las celdas editadas (ver nota en tabla()).
    ], { small: true, textCols: coberturaRealizadaPct(r) >= 1 ? [1, 2, 4] : [1, 2], id: 'g04-calc-clasificacion', idsFilas: [...r.meta.reducibles, ...r.meta.noReducibles] })),
    avisoCream('Esta clasificación es la misma para cualquier recibo con la misma tarifa y el mismo patrón en la ' +
      'columna "$/kW" -- no es un supuesto por tarifa, se lee directo del recibo de cada cliente.'),
  ], r));
  return art;
}

// ---------- 05: consumo anual ----------
function s05(r, _leido, onToggle) {
  const art = crearSeccion(5, 'Consumo anual: base disponible', '¿Con qué consumo anual se dimensiona el sistema?', r, onToggle);
  const historial = r.historial;
  if (historial && historial.length >= 3) {
    // "Comprobado" solo si el historial viene impreso en el recibo; capturado a mano = "Declarado".
    art.append(badgeEstado(r.historialDelRecibo ? 'comprobado' : 'declarado'));
    // BUG REAL encontrado y corregido 2026-11-11, mismo patron que s01 (ver commit
    // 9ecd60a): este parrafo SOLO se crea cuando ya hay >=3 periodos de historial -- un
    // cliente nuevo normalmente arranca SIN historial todavia, mientras que una
    // cotizacion ya definitiva/validada casi siempre si lo tiene. Usaba p() (id
    // secuencial), asi que TODOS los parrafos de esta seccion que vienen despues
    // (incluyendo los del bloqueCalculo de abajo) se recorrian un id segun si el
    // cliente tenia o no historial -- exactamente la clase de bug que el usuario
    // reporto ("en la definitiva me abre con el texto que puse, en una cotizacion nueva
    // me pone el texto general"): un cliente nuevo tipicamente NO tiene historial
    // todavia, asi que cualquier edicion guardada con historial presente apuntaba a un
    // parrafo distinto al abrir sin historial. Id FIJO para que esto ya no se repita.
    art.append(campoEditableConId('p', null, `El propio recibo trae impreso un historial de ${historial.length} períodos ya facturados — es ` +
      'la base más confiable para calcular el consumo anual, mejor que suponer que todos los meses son iguales al último período.', 's5-historial-intro'));
    const meses = historial.map(x => `${x.mes}${x.anio}`);
    // Bug real reportado por el usuario, 2026-11-01: esta grafica usaba el kWh CRUDO de
    // cada periodo (tal como viene impreso) para la barra Y TAMBIEN para la linea de
    // "promedio", mientras que la tabla de "Consumo mensual normalizado" de mas abajo usa
    // los mismos periodos ya normalizados a kWh/mes. Para tarifas NO domesticas esto no se
    // notaba (el factor de normalizacion es 1:1, 30.5÷30.5). Para tarifas domesticas (01/
    // DAC, periodos BIMESTRALES) el kWh crudo es el doble del valor mensual -- el
    // "promedio" de esta grafica salia 2x mas alto que el "Consumo mensual normalizado" de
    // la tabla de abajo, dos numeros distintos para la misma idea en la misma seccion. Se
    // usa r.consumosMensualesUsados (ya normalizado, mismo orden que historial) para que la
    // grafica y la tabla de abajo digan siempre el mismo numero.
    const kwhNormalizado = r.consumosMensualesUsados;
    const kwhCrudo = historial.map(x => x.kwh);
    const prom = kwhNormalizado.reduce((a, b) => a + b, 0) / kwhNormalizado.length;
    art.append(graficoToggle('g05-historial', 'Gráfica de consumo normalizado por período',
      barraAgrupada(meses, textoChico('Consumo normalizado a kWh/mes'), kwhNormalizado, textoChico('Promedio mensual'), kwhNormalizado.map(() => prom))));
    // textCols:[1,2] -- tabla de trazabilidad (kWh capturados del historial, no un
    // monto en pesos ni un resultado financiero) -- mismo criterio/bug que g02-datos-
    // recibo-a, reportado por el usuario, 2026-11-05 continuacion 11.
    art.append(graficoToggle('g05-historial-tabla', 'Tabla de consumo facturado por período', tabla(['Período', 'Consumo facturado (real, tal como en el recibo)', 'Normalizado a kWh/mes'],
      historial.map((x, i) => [`${x.mes} ${x.anio}`, `${kwhCrudo[i].toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, `${kwhNormalizado[i].toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`]),
      { small: true, textCols: [1, 2], id: 'g05-historial-tabla' })));
  } else {
    art.append(badgeEstado('supuesto'));
  }
  // textCols:[1] -- 3 de las 4 filas son datos capturados/derivados (periodo, criterio
  // de base, consumo anual en kWh), no montos en pesos -- misma logica que g02-calc-
  // mapa: se deja editable aunque la ultima fila ("Gasto anual de referencia") si
  // muestre un monto, porque el marcado visual al editar ya es suficiente salvaguarda
  // y tabla() no soporta proteger una sola celda dentro de una columna. Bug real
  // reportado por el usuario, 2026-11-05 continuacion 11.
  art.append(graficoToggle('g05-base-trabajo', 'Tabla de base de trabajo y consumo anual de referencia', tabla(['Base de trabajo', 'Resultado'], [
    ['Período observado', r.periodoKwh && r.periodoDias ? `${r.periodoKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh en ${r.periodoDias} días` : 'por confirmar'],
    ['Base usada para el consumo anual', r.basisConsumo],
    ['Consumo anual de referencia', `${r.annualKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh/año`],
    ['Gasto anual de referencia', M(r.annualbefore) + ' con IVA y 12 cuotas de DAP'],
  ], { textCols: [1], id: 'g05-base-trabajo' })));
  if (historial && historial.length >= 6) {
    art.append(avisoCream(`El consumo anual se promedia con el historial real de consumo del propio recibo (${historial.length} períodos) -- no es una extrapolación de un solo mes.`));
  } else {
    art.append(avisoCream('Por ahora solo se tiene el período facturado actual (sin historial, o con pocos períodos ' +
      'capturados). El historial de consumo de 12 meses, cuando esté disponible, debe capturarse para promediar ' +
      'una base más representativa antes de comprometer una cifra de ahorro definitiva.'));
  }
  const hayHistorialUsado = historial && historial.length > 0;
  art.append(bloqueCalculo(5, [
    p(hayHistorialUsado
      ? 'Fórmula: se promedian TODOS los períodos de historial capturados -- cada uno normalizado a kWh/mes antes ' +
        'de promediar (así un período de 28 días no pesa distinto a uno de 32), y ese promedio se multiplica por ' +
        '12 para el consumo anual. Nunca se descarta ningún período real capturado, sea 1 solo o 12:'
      : 'Fórmula: sin historial capturado, se usa el único dato real disponible -- el período que se está ' +
        'facturando ahora, normalizado a kWh/mes y multiplicado por 12 para el consumo anual:'),
    // textCols:[1] -- kWh capturado/derivado del historial, no un monto en pesos. Bug
    // real reportado por el usuario, 2026-11-05 continuacion 11.
    graficoToggle('g05-calc-periodos', 'Tabla de períodos usados', tabla(['Período usado', `kWh/mes (período ÷ ${r.mesesPorPeriodo} ${r.mesesPorPeriodo === 1 ? 'mes' : 'meses'})`], hayHistorialUsado
      ? r.consumosMensualesUsados.map((kwh, i) => [`Historial P${i + 1}`, `${kwh.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`])
      : [['Período facturado actual (sin historial)', `${r.periodoKwh.toLocaleString('en-US')} kWh ÷ ${r.mesesPorPeriodo} ${r.mesesPorPeriodo === 1 ? 'mes' : 'meses'} = ${r.consumosMensualesUsados[0].toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`]],
      { small: true, textCols: [1], id: 'g05-calc-periodos' })),
    graficoToggle('g05-calc-formula', 'Tabla de fórmula del consumo anual', (() => {
      // Bug real encontrado en auditoria, 2026-11-10: esta fila mostraba r.annualKwh/12,
      // pero el numero que de verdad entra a dimensionarHorasSol() (y decide cuantos
      // paneles se proponen) es el promedio directo de r.consumosMensualesUsados --
      // resultado.js ya NO calcula annualKwh como consumoMensual*12 (se cambio a
      // extrapolar mes a mes con los dias reales del calendario, ver su propio
      // comentario "Antes: consumoMensual * 12"), asi que dividir annualKwh/12 ya no
      // reproduce el mismo numero (diferencia tipica <0.5%, sin efecto en el numero de
      // paneles, pero la explicacion debe decir el numero REAL que se uso).
      const sumaPeriodos = r.consumosMensualesUsados.reduce((a, b) => a + b, 0);
      const consumoMensualReal = sumaPeriodos / r.consumosMensualesUsados.length;
      return tabla(['Variable', 'Cómo se obtuvo', 'Valor'], [
        ['Suma de los períodos de arriba', r.consumosMensualesUsados.map(v => v.toFixed(1)).join(' + '), `${sumaPeriodos.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh`],
        ['Consumo mensual normalizado', `Suma ÷ ${r.consumosMensualesUsados.length} período(s)`, `${consumoMensualReal.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`],
        ['Consumo anual de referencia', 'Consumo mensual × 12', `${r.annualKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh/año`],
      ], { small: true, textCols: [1], id: 'g05-calc-formula' });
    })()),
    avisoCream(`Base usada: ${r.basisConsumo}.`),
  ], r));
  return art;
}

// ---------- 06: sistema propuesto (+ condiciones del inmueble) ----------
function s06(r, _leido, onToggle) {
  const art = crearSeccion(6, `Sistema propuesto: ${r.n} paneles de ${r.moduloWp} W`, 'Paneles → inversor → inmueble ↔ red. ¿Qué se instalaría?', r, onToggle);
  // Cada chip del esquema es editable (textoChico) -- hueco real encontrado en el
  // barrido final de 2026-11-05 continuacion 9 (antes era innerHTML crudo). Las
  // flechas (→/↔) son solo conectores visuales, se quedan fijas.
  // Envuelto en graficoToggle() -- bug real reportado por el usuario, 2026-11-09,
  // insistido varias veces ("ya van como 10 veces que te digo que esto lo apague"):
  // este esquema NUNCA tuvo ningun control de apagado, a diferencia de CUALQUIER otra
  // grafica/tabla de este proyecto -- no es que el boton no funcionara, es que no
  // existia ningun boton. Mismo mecanismo probado (graficoToggle + CLASES_OMITIR en
  // propuestaDom.js) que ya usa el resto de la seccion, en vez de inventar algo nuevo.
  const esquema = el('div', 'esquema-sistema');
  esquema.append(
    el('span', null, textoChico('☀️ Paneles')), el('span', 'flecha', '→'),
    el('span', null, textoChico('⚡ Inversor')), el('span', 'flecha', '→'),
    el('span', null, textoChico('🏠 Inmueble')), el('span', 'flecha-doble', '↔'),
    el('span', null, textoChico('🔌 Red CFE')),
  );
  art.append(graficoToggle('g06-esquema', 'Esquema Paneles → Inversor → Inmueble ↔ Red CFE', esquema));
  const acKw = r.kwp / 1.2;
  art.append(graficoToggle('g06-sistema', 'Tabla de partes del sistema propuesto', tabla(['Parte del sistema', 'Cantidad y función'], [
    ['Paneles', `${r.n} módulos de ${r.moduloWp} W: ${r.kwp.toFixed(2)} kWp de potencia nominal. Marca y modelo por confirmar.`],
    ['Inversor', `${acKw.toFixed(2)} kW AC como capacidad de cálculo económico; equipo comercial por seleccionar.`],
    ['Relación DC:AC', '1.2 — el inversor se dimensiona más chico que la suma de los paneles a propósito (práctica estándar de la industria, no un error de cálculo): los paneles casi nunca producen su potencia máxima al mismo tiempo.'],
    ['Estructura', 'Compatible con cubierta y panel. Anclajes, viento y cargas por calcular.'],
    ['Conexiones y protecciones', 'Cables DC/AC, conectores, canalización, protecciones y puesta a tierra previstos.'],
    ['Monitoreo', 'Consulta de producción, según solución y comunicaciones disponibles.'],
    ['Espacio preliminar', `${(r.n * 4).toLocaleString('en-US')} m² con pasillos, como provisión de 4 m² por módulo; sujeto a levantamiento.`],
    ['Baterías / respaldo', 'No incluidas. No hay respaldo durante apagones en esta propuesta.'],
  ], { textCols: [1], id: 'g06-sistema' })));
  art.append(avisoCream('Es una distribución conceptual, sin levantamiento validado: no es prueba de cabida, ' +
    'escala exacta ni seguridad estructural. La potencia y las cantidades presupuestadas no sustituyen el plano ' +
    'y los cálculos de ingeniería.'));

  if (r.fotoSembrado) {
    art.append(subtitulo(6, 'sembrado', 'Distribución de paneles sobre el techo/azotea (sembrado)'));
    const img = document.createElement('img');
    img.src = r.fotoSembrado.url || r.fotoSembrado.dataUrl; // .url desde que vive en Supabase Storage (2026-11-17); .dataUrl de respaldo para estudios guardados antes
    img.alt = 'Distribución de paneles sobre el techo/azotea';
    img.className = 'seccion-img-sembrado';
    art.append(img);
    art.append(badgeEstado('declarado'));
    // Pedido explicito del usuario, 2026-11-14 (auditoria metodologica -- "paneles y
    // potencia deben coincidir en resumen, tablas, texto Y SEMBRADO"): antes nada
    // comparaba el numero de paneles CALCULADO (r.n, puede cambiar si se recalcula con
    // otro historial/cobertura despues de haber sembrado) contra los paneles que de
    // verdad quedaron dibujados en esta imagen (sembradorAuto.paneles.length, un
    // snapshot congelado desde "③ Sembrar paneles"). Sin este aviso, un recalculo
    // posterior podia dejar el sembrado desactualizado sin que se notara.
    const panelesSembrados = r.sembradorAuto && Array.isArray(r.sembradorAuto.paneles) ? r.sembradorAuto.paneles.length : null;
    if (panelesSembrados != null && panelesSembrados !== r.n) {
      art.append(avisoCream(`⚠️ Este sembrado tiene ${panelesSembrados} panel(es) dibujado(s), pero el cálculo ` +
        `actual propone ${r.n} -- probablemente se recalculó (otro consumo, cobertura o historial) después de ` +
        'sembrar. Vuelve a usar "③ Sembrar paneles" (pestaña Datos y recibo) para que la imagen coincida con el ' +
        'número vigente, o confirma cuál de los dos quieres mostrarle al cliente.'));
    }
  }

  // --- Condiciones actuales del inmueble (dato nuevo que no tenia un lugar en las 21
  // paginas de Python; se integra aqui -- ver propuesta al usuario de no crear una
  // seccion 22 automatica, sino usar el espacio natural de "sistema propuesto"). ---
  const inm = r.inmueble || {};
  const hayDatos = Object.values(inm).some(v => v);
  art.append(subtitulo(6, 'condiciones-inmueble', 'Condiciones actuales del inmueble'));
  if (!hayDatos) {
    art.append(badgeEstado('pendiente'));
    art.append(avisoCream('Sin datos capturados todavía del sitio. Completar en "Datos y recibo → Condiciones ' +
      'del inmueble" cuando se tenga la visita o la información del cliente.'));
  } else {
    // Ids FIJOS (este y el de abajo, 'recuadro-implica') -- mismo motivo que
    // s5-historial-intro/s2-aviso-nombre: este bloque entero (y por tanto estos 2
    // parrafos) solo existe cuando ya hay datos del inmueble capturados -- un cliente
    // nuevo normalmente NO los tiene todavia, a diferencia de una cotizacion ya
    // definitiva. Sin id fijo, los parrafos que vienen despues en esta seccion se
    // desfasarian segun si hayDatos es true o false.
    art.append(campoEditableConId('p', null, 'Resumen de la situación actual, según lo capturado (ver estados: declarado = lo dijo el ' +
      'cliente; pendiente = falta confirmarlo).', 's6-inmueble-resumen'));
    const filaCondicion = (etiqueta, valor) => [etiqueta, valor || '— pendiente —'];
    art.append(graficoToggle('g06-inmueble', 'Tabla de condiciones actuales del inmueble', tabla(['Condición', 'Dato'], [
      filaCondicion('Actividad del inmueble', inm.actividad),
      filaCondicion('Horarios y días de operación', inm.horarios),
      filaCondicion('Equipos principales / cambios previstos', inm.equipos),
      filaCondicion('Tensión y fases', inm.tensionFases),
      filaCondicion('Tablero e interruptor principal', inm.tablero),
      filaCondicion('Transformador', inm.transformador),
      filaCondicion('Tierra física', inm.tierraFisica),
      filaCondicion('Punto de conexión posible', inm.puntoConexion),
      filaCondicion('Tipo y estado de cubierta', inm.cubierta),
      filaCondicion('Dimensiones / área disponible', inm.areaDisponible ? `${inm.areaDisponible} (${inm.areaFuente === 'medida' ? 'medida' : 'estimada'})` : null),
      filaCondicion('Sombras, obstáculos, accesos', inm.sombras),
      filaCondicion('Sistemas solares/baterías existentes', inm.sistemasExistentes),
      filaCondicion('Fecha de visita y notas', [inm.fechaVisita, inm.notas].filter(Boolean).join(' — ')),
    ], { small: true, textCols: [1], id: 'g06-inmueble' })));
    // textoEditable (antes era el() con innerHTML crudo, incluido un <strong>) --
    // hueco real encontrado en el barrido final de 2026-11-05 continuacion 9. El
    // sistema de edicion solo soporta texto plano (mismo criterio en todo el
    // proyecto -- el pegado ya se sanitiza a texto plano a proposito), asi que se
    // pierde el <strong> del prefijo al volverse editable; se prefiere eso a dejarlo
    // sin poder editar.
    art.append(campoEditableConId('div', 'recuadro-implica',
      'Qué implica para la propuesta: estos datos son los que la persona declaró o se observaron ' +
      'en sitio; no reemplazan un levantamiento técnico. No se deduce tensión o fases solo por el número de hilos ' +
      'del recibo, y ninguna fotografía o inspección visual aquí descrita es un dictamen estructural.', 's6-inmueble-implica'));
  }
  const fotosInm = r.fotosInmueble || [];
  if (fotosInm.length) {
    const galeria = el('div', 'galeria-fotos-inmueble-vista');
    fotosInm.forEach((foto, i) => {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = foto.url || foto.dataUrl; // .url desde que vive en Supabase Storage (2026-11-17); .dataUrl de respaldo para estudios guardados antes
      img.alt = foto.etiqueta || `Foto del inmueble ${i + 1}`;
      const cap = document.createElement('figcaption');
      cap.textContent = foto.etiqueta || `Foto ${i + 1}`;
      fig.append(img, cap);
      galeria.append(fig);
    });
    art.append(galeria);
  }
  const genPanelMensual = r.n ? r.gen / 12 / r.n : 0;
  const consumoMensualRef = r.annualKwh / 12;
  const cobertura = r.cobertura || 1;
  const consumoACubrir = consumoMensualRef * cobertura;
  // La fila "Paneles necesarios" antes NO incluia la cobertura en la cuenta mostrada --
  // la formula real (motor.js, dimensionarHorasSol) SI la multiplica: n = ceil(consumo *
  // cobertura / genPanel). Con cobertura = 1.0 (el valor por defecto) esto no se notaba
  // porque multiplicar por 1 no cambia nada, pero con cualquier otro valor capturado en el
  // formulario, la formula mostrada no habria reproducido el numero real de paneles.
  // Corregido para que la tabla muestre EXACTAMENTE la misma cuenta que ya corrio el motor
  // (pedido del usuario, 2026-11-01: "pon la formula como obtuviste la cantidad de paneles").
  art.append(bloqueCalculo(6, [
    p('Fórmula de dimensionamiento: número de paneles = (consumo mensual de referencia × cobertura objetivo) ÷ ' +
      'generación mensual estimada de UN panel, redondeado al entero superior (nunca se instala una fracción de panel); ' +
      'si el resultado excede al entero inferior en menos de 0.5 % no se agrega un panel extra, porque esa diferencia no cambia ninguna cifra del estudio de forma material. ' +
      'Paso a paso, con los números reales de este estudio:'),
    graficoToggle('g06-calc-formula', 'Tabla de fórmula de dimensionamiento', tabla(['Paso', 'Qué incluye', 'Operación', 'Resultado'], [
      ['1', 'Consumo mensual de referencia', r.basisConsumo || 'Normalizado del período facturado', `${consumoMensualRef.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`],
      ['2', 'Consumo a cubrir (con margen de cobertura)', `${consumoMensualRef.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes × ${cobertura} de cobertura`, `${consumoACubrir.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`],
      ['3', `Generación mensual de 1 panel (${r.moduloWp} W)`, `${r.moduloWp} W ÷ 1000 × ${r.horasUtiles} h-sol/día × 365 días ÷ 12 meses`, `${genPanelMensual.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh/mes`],
      ['4', 'Paneles necesarios', `${consumoACubrir.toLocaleString('en-US', { maximumFractionDigits: 1 })} kWh ÷ ${genPanelMensual.toLocaleString('en-US', { maximumFractionDigits: 2 })} kWh = ${(consumoACubrir / genPanelMensual).toLocaleString('en-US', { maximumFractionDigits: 2 })}, redondeado al entero (tolerancia 0.5 %)`, `${r.n} paneles`],
      ['5', 'Potencia nominal del sistema', `${r.n} paneles × ${r.moduloWp} W ÷ 1000`, `${r.kwp.toFixed(2)} kWp`],
    ], { small: true, textCols: [1, 2], id: 'g06-calc-formula' })),
    avisoCream(r.metodoGeneracion || 'Criterio de horas-sol fijas, no una simulación con PVGIS ni datos de irradiancia reales del sitio.'),
  ], r));
  return art;
}

// ---------- 07: produccion ----------
function s07(r, _leido, onToggle) {
  const art = crearSeccion(7, 'Cuánta electricidad podría producir', '¿Cuánta energía generarían los paneles al año?', r, onToggle);
  // Comparativo promedio mensual, visible de entrada (no escondido en "Cómo se
  // calculó") -- pedido explicito del usuario: "normalmente yo hago el calculo de
  // generacion promedio mensual y lo cotejo con el calculo promedio mensual del
  // recibo", preguntando donde queda indicado eso. Antes solo existia como total
  // ANUAL (r.gen, r.annualKwh) o repartido dentro de graficas/bloques colapsados --
  // aqui se muestra el mismo par de numeros ya promediados por mes, uno al lado del
  // otro, con la diferencia explicita.
  // Presentación en bimestres (2026-11-22, "Presentación en bimestres para recibos
  // bimestrales"): la presentación sigue al recibo -- si r.esBimestral (periodoDias >=
  // 45, detectado por el dato, nunca por el nombre de la tarifa), estos promedios se
  // reparten entre 6 bimestres en vez de 12 meses. El equivalente mensual (bimestre ÷
  // 2) se muestra también, rotulado explícito, para quien esté acostumbrado a pensar en
  // meses -- nunca se oculta el dato bimestral real detrás de uno derivado.
  const nPeriodosAnio = r.esBimestral ? 6 : 12;
  const genPromPeriodo = r.gen / nPeriodosAnio;
  const consumoPromPeriodo = r.annualKwh / nPeriodosAnio;
  const difPeriodo = genPromPeriodo - consumoPromPeriodo;
  const etiquetaPeriodo = r.esBimestral ? 'bimestral' : 'mensual';
  const equivMensual = (v) => r.esBimestral ? ` — equivalente mensual (bimestre ÷ 2): ${(v / 2).toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh` : '';
  art.append(subtituloChico(7, 'promedios-mensuales', `Comparación de promedios ${etiquetaPeriodo}es`));
  art.append(graficoToggle('g07-tarjetas-promedios', `Tarjetas: comparación de promedios ${etiquetaPeriodo}es`, tarjetas([
    [`${genPromPeriodo.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, `Generación promedio ${etiquetaPeriodo} estimada (con los paneles propuestos)${equivMensual(genPromPeriodo)}`],
    [`${consumoPromPeriodo.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, `Consumo promedio ${etiquetaPeriodo} (de su recibo)${equivMensual(consumoPromPeriodo)}`],
    [`${difPeriodo >= 0 ? '+' : ''}${difPeriodo.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, (difPeriodo >= 0 ? 'Excedente' : 'Déficit') + ` promedio ${etiquetaPeriodo} estimado`],
  ])));
  art.append(p(`El consumo promedio ${etiquetaPeriodo} sale de ${r.basisConsumo || 'el período facturado'} (ver sección ${refSeccion(5, r)}). La ` +
    `generación promedio ${etiquetaPeriodo} es la misma cifra fija en los ${nPeriodosAnio} ${r.esBimestral ? 'bimestres' : 'meses'} (criterio de horas-sol, no varía por período -- ` +
    `ver aviso abajo). Esta comparación es de PROMEDIOS; para ver ${r.esBimestral ? 'bimestre por bimestre' : 'mes por mes'} contra su historial real, baja a la ` +
    'gráfica de abajo.'));
  art.append(graficoToggle('g07-tarjetas-rendimiento', 'Tarjetas: producción anual y rendimiento', tarjetas([
    [`${r.gen.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, 'Producción anual estimada (horas-sol, criterio del usuario)'],
    [(r.gen / r.kwp).toLocaleString('en-US', { maximumFractionDigits: 2 }), 'kWh por kWp al año de referencia'],
    [`${r.kwp.toFixed(2)} kWp`, 'Potencia nominal de cálculo'],
  ])));
  art.append(p('El segundo número (kWh por kWp al año) es un indicador de rendimiento. Con el criterio fijo de ' +
    'horas-sol que se explica abajo, ese número sale prácticamente igual sin importar el predio o el tamaño del ' +
    'sistema — no es un error de cálculo ni algo específico de este inmueble.'));
  // Comparativo contra el historial REAL del recibo (no la extrapolacion plana de
  // abajo) -- pedido explicito del usuario: "ver la capacidad generada mensualmente
  // con los paneles propuestos... contra lo que se consume por mes en promedio del
  // recibo... asi me quedaria mas claro y al cliente como se comporta". La generacion
  // mensual sigue siendo el mismo criterio de horas-sol fijas (un solo numero
  // repetido), pero el consumo aqui es el dato real facturado de cada periodo del
  // historial, no un promedio plano -- asi se ve si algun mes real del cliente ya
  // supera o se queda corto respecto a lo que generarian los paneles propuestos.
  // Corrección 3 (encargo 2026-11-19, "7 correcciones de salida") + Parte 3 del
  // encargo "Arreglar la conclusión vieja y los textos guardados" (2026-11-20): el
  // cliente debe ver UNA sola de estas 2 gráficas, nunca las 2 ni la instrucción de
  // edición de arriba -- "la ruta del cliente los excluye siempre, sin importar las
  // banderas de visibilidad guardadas en el proyecto". Antes cuál de las 2 era "la
  // primaria" dependía de _graficosExcluidosActual (primariaG07 = la primera de la
  // lista que NO estuviera apagada individualmente), un cálculo indirecto que podía
  // quedar desalineado. Ahora es una regla FIJA: si hay historial disponible (datos
  // reales de ESTE cliente), esa es la que llega al cliente y la extrapolada SIEMPRE
  // se marca 'alternativa-pdf-secundaria' (CLASES_OMITIR en propuestaDom.js/excel.js)
  // -- sin consultar ninguna otra bandera. Si el admin apaga individualmente
  // g07-historial (grafico-apagado, mecanismo distinto, ya excluido por su propio
  // toggle), la extrapolada queda como la única visible de verdad, tanto en pantalla
  // como al cliente, sin necesitar esta marca. En pantalla ambas se siguen viendo y
  // pudiéndose apagar individualmente igual que antes -- esto solo decide qué llega al
  // documento del cliente cuando las 2 están genuinamente activas.
  const hayAlternativaHistorialG07 = !!(r.historial && r.historial.length >= 2);
  // Revisión v4 del encargo "Arreglar la conclusión vieja..." (2026-11-20): bug real
  // encontrado en el COBAEP -- `hayAlternativaHistorialG07` solo revisa si HAY DATOS de
  // historial, no si g07-historial está realmente visible (el admin pudo haberla
  // apagado individualmente en una sesión anterior, ej. cuando el recibo todavía
  // traía datos mezclados de otro servicio). La nota "Alternativa a la gráfica de
  // arriba..." de g07-extrapolado se seguía agregando con la sola condición
  // `hayAlternativaHistorialG07` -- si historial estaba apagada, esa nota quedaba
  // apuntando a una gráfica que el cliente NUNCA ve, y encima g07-extrapolado (la
  // única visible en ese caso) no se marcaba 'alternativa-pdf-secundaria' (correcto,
  // es la única), así que esa nota colgante SÍ llegaba al documento del cliente.
  // `g07HistorialVisible` es la condición correcta para las dos decisiones de abajo.
  const g07HistorialVisible = hayAlternativaHistorialG07 && !_graficosExcluidosActual.includes('g07-historial');
  if (hayAlternativaHistorialG07) {
    const genMensualEstimada = r.gen / 12;
    // Bug real reportado por el usuario, 2026-11-01: esta grafica comparaba generacion
    // MENSUAL contra el kWh CRUDO de cada periodo de historial -- para periodos
    // BIMESTRALES (domesticas 01/DAC siempre, y PDBT a veces -- ver resultado.js,
    // hallazgo 2026-11-18: PDBT no siempre se factura mensual) eso compara un numero
    // mensual contra uno bimestral (el doble), haciendo ver que el sistema genera mucho
    // menos de lo que realmente consume cada mes. Se usa r.consumosMensualesUsados (ya
    // normalizado a kWh/mes con los DIAS REALES de cada periodo, mismo orden que
    // r.historial) para que ambas barras esten en la misma unidad -- mismo fix que en la
    // seccion 5.
    //
    // Presentación en bimestres (2026-11-22): "la presentación sigue al recibo" -- un
    // revisor comparando este estudio contra un recibo bimestral no encuentra ninguna
    // cifra mensual impresa ahí (todas son derivadas), así que para r.esBimestral se
    // hace lo CONTRARIO del fix de arriba: en vez de normalizar el historial hacia
    // abajo a kWh/mes, se usa el kWh CRUDO del historial (ya es kWh/bimestre, tal cual
    // el recibo) y se multiplica la generación estimada ×2 para que ambas barras queden
    // en la unidad del recibo. Mismos datos que la rama mensual, ninguna cifra nueva.
    const generacionPeriodo = r.esBimestral ? genMensualEstimada * 2 : genMensualEstimada;
    const consumosPeriodo = r.esBimestral ? r.historial.map(h => h.kwh) : r.consumosMensualesUsados;
    const unidadPeriodo = r.esBimestral ? 'kWh/bimestre' : 'kWh/mes';
    art.append(grupoGraficosAlternativos('Elige cuál gráfica de generación vs. consumo dejar visible aquí -- las ' +
      'dos explican algo muy similar (no hace falta repetir ambas para el mismo cliente):'));
    const subtituloHistorialG07 = subtituloChico(7, 'generacion-vs-historial', `Generación ${r.esBimestral ? 'bimestral' : 'mensual'} estimada vs. su consumo real facturado`);
    // Si g07-historial está apagada individualmente, este subtítulo (que la etiqueta)
    // se excluye también del documento del cliente -- revisión v4 del encargo: sin
    // esto, el cliente veía el subtítulo "flotando" sin ninguna gráfica debajo (la
    // gráfica misma ya se excluía bien via 'grafico-apagado'). En pantalla el admin lo
    // sigue viendo siempre, como etiqueta del toggle apagado.
    if (!g07HistorialVisible) subtituloHistorialG07.classList.add('alternativa-pdf-secundaria');
    art.append(subtituloHistorialG07);
    const nodoG07Historial = graficoToggle('g07-historial', 'Generación vs. su consumo REAL del historial', barraAgrupada(
      r.historial.map(h => `${h.mes} ${h.anio}`),
      textoChico(`Generación ${r.esBimestral ? 'bimestral' : 'mensual'} estimada con los paneles propuestos`), r.historial.map(() => generacionPeriodo),
      textoChico(r.esBimestral ? `Su consumo real (${unidadPeriodo}) ese período` : 'Su consumo normalizado a kWh/mes ese período'), consumosPeriodo,
    ), { notaAlternativa: 'Alternativa a la gráfica de abajo (generación vs. consumo EXTRAPOLADO) -- esta usa el consumo real de cada período de su historial.' });
    // g07-historial ya NUNCA se marca 'alternativa-pdf-secundaria' -- cuando existe (y
    // no está apagada individualmente), siempre es la que llega al cliente (ver nota
    // arriba).
    art.append(nodoG07Historial);
    art.append(p(r.esBimestral
      ? `Cada barra de consumo es el dato real impreso en su propio recibo para ese período, en ${unidadPeriodo} -- ` +
        `tal como lo factura CFE, sin convertirlo a un equivalente mensual. La generación estimada (${unidadPeriodo}) es el ` +
        `mismo criterio de horas-sol de cada mes, sumado en pares para quedar en la misma unidad que su recibo.`
      : `Cada barra de "consumo normalizado a kWh/mes" parte del dato real impreso en su propio recibo para ` +
        'ese período, convertido a su equivalente mensual (así un período bimestral no se compara contra una ' +
        'generación mensual como si fuera el mismo). La generación estimada es la misma para los ' +
        `${r.historial.length} períodos porque el criterio de horas-sol fijas no varía mes a mes (ver aviso abajo); ` +
        'compararla contra cada período real muestra en cuáles meses el sistema propuesto generaría más o menos de lo ' +
        'que ese período concreto consumió.'));
  }
  // r.rowsPresentacion (2026-11-22): mismos datos de r.rows, agregados en 6 bimestres
  // cuando r.esBimestral -- "Bimestre 1".."Bimestre 6" ya vienen en el campo `mes`, por
  // eso el resto de este bloque no necesita ningún chequeo adicional de esBimestral.
  const mesesAbrev = r.esBimestral ? r.rowsPresentacion.map(x => x.mes.replace('Bimestre', 'Bim')) : r.rowsPresentacion.map(x => x.mes.slice(0, 3));
  const nodoG07Extrapolado = graficoToggle('g07-extrapolado', `Generación vs. consumo EXTRAPOLADO (los ${r.esBimestral ? '6 bimestres' : '12 meses'})`,
    barraAgrupada(mesesAbrev, textoChico('Generación estimada'), r.rowsPresentacion.map(x => x.generacionKwh), textoChico('Consumo extrapolado'), r.rowsPresentacion.map(x => x.consumoExtrapoladoKwh)),
    g07HistorialVisible
      ? { notaAlternativa: 'Alternativa a la gráfica de arriba (generación vs. consumo real del historial) -- esta usa el consumo extrapolado de un año completo, no el historial real.' }
      : {});
  // Regla fija (ver nota arriba): si g07-historial está genuinamente visible, la
  // extrapolada SIEMPRE es la alternativa para el documento del cliente. Si
  // g07-historial está apagada individualmente, la extrapolada queda como la única
  // visible de verdad (ni se marca secundaria, ni carga una nota colgante que
  // referencie una gráfica que el cliente nunca ve).
  if (g07HistorialVisible) {
    nodoG07Extrapolado.classList.add('alternativa-pdf-secundaria');
  }
  art.append(nodoG07Extrapolado);
  art.append(detalle('Ver detalle', tabla([r.esBimestral ? 'Bimestre' : 'Mes', 'Generación estimada', 'Consumo extrapolado'],
    r.rowsPresentacion.map(x => [x.mes, `${x.generacionKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`, `${x.consumoExtrapoladoKwh.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh`]), { small: true, id: 'g07-detalle-mensual' })));
  art.append(badgeEstado('supuesto'));
  art.append(avisoCream(r.metodoGeneracion || 'Criterio preliminar de horas-sol fijas (4.5 h/día × 365 días/año, criterio del usuario), ' +
    'no una simulación con PVGIS ni datos de irradiancia reales del sitio. No hay simulación de sombras exactas ' +
    'del inmueble ni descuento de pérdidas de sistema. Generar el equivalente al 100% de los kWh consumidos no ' +
    'significa ahorrar el 100% de la factura ni disponer de respaldo durante apagones.'));
  art.append(bloqueCalculo(7, [
    p(`Fórmula: generación anual = potencia nominal del sistema (kWp) × un índice de "kWh por kWp al año" que ` +
      `sale del criterio fijo de horas-sol (mismo valor para cualquier predio con este criterio, por eso es un ` +
      `número casi constante -- ver sección ${refSeccion(6, r)} para cómo se obtuvo el número de paneles/kWp).`),
    graficoToggle('g07-calc-formula', 'Tabla de fórmula de generación anual', tabla(['Variable', 'Cómo se obtuvo', 'Valor'], [
      ['Potencia nominal', `Sección ${refSeccion(6, r)}: paneles × W por panel ÷ 1000`, `${r.kwp.toFixed(2)} kWp`],
      ['Índice kWh/kWp al año', `${r.horasUtiles} h-sol/día × 365 días/año (criterio del usuario)`, `${(r.gen / r.kwp).toLocaleString('en-US', { maximumFractionDigits: 2 })} kWh/kWp`],
      ['Generación anual estimada', `${r.kwp.toFixed(2)} kWp × ${(r.gen / r.kwp).toLocaleString('en-US', { maximumFractionDigits: 2 })} kWh/kWp`, `${r.gen.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh/año`],
    ], { small: true, textCols: [1], id: 'g07-calc-formula' })),
    p('La generación mensual de cada mes (usada en la gráfica arriba) reparte este mismo total anual entre los 12 ' +
      'meses por igual -- este modelo no simula variación estacional real de irradiancia mes a mes, solo el total anual.'),
  ], r));
  return art;
}

// ---------- 08: impacto ambiental ----------
function s08(r, _leido, onToggle) {
  const art = crearSeccion(8, 'Impacto ambiental estimado', '¿Cuánto CO2 evitaría generar su propia electricidad?', r, onToggle);
  const co2Kg = r.gen * FACTOR_CO2_KG_KWH, co2Ton = co2Kg / 1000, arboles = co2Kg / CO2_KG_POR_ARBOL_ANIO;
  art.append(p('Generar su propia electricidad con el sol, en vez de tomarla de la red (que en México todavía se ' +
    'produce en buena parte quemando combustibles), evita que se emita cierta cantidad de CO2 cada año que el sistema esté funcionando.'));
  art.append(graficoToggle('g08-tarjetas-impacto', 'Tarjetas: CO2 evitado y equivalente en árboles', tarjetas([
    [`${co2Ton.toLocaleString('en-US', { maximumFractionDigits: 1 })} ton`, 'CO2 evitado estimado, cada año'],
    [`${arboles.toLocaleString('en-US', { maximumFractionDigits: 0 })} árboles`, 'Equivalente en árboles urbanos durante un año'],
    [`${(co2Ton * 25).toLocaleString('en-US', { maximumFractionDigits: 0 })} ton`, 'CO2 evitado acumulado en 25 años (sin degradación)'],
  ])));
  art.append(badgeEstado('supuesto'));
  art.append(avisoCream(`Estimación de referencia: ${FACTOR_CO2_KG_KWH} kg de CO2 evitado por cada kWh generado ` +
    '(factor de emisión del Sistema Eléctrico Nacional, varía por año según lo publicado por SEMARNAT/CFE) y ~' +
    `${CO2_KG_POR_ARBOL_ANIO.toFixed(0)} kg de CO2 absorbido por árbol urbano al año. No es una certificación de bono de carbono ni una medición propia del inmueble.`));
  art.append(bloqueCalculo(8, [
    p('Fórmulas (constantes de referencia, no específicas de este inmueble):'),
    graficoToggle('g08-calc-formula', 'Tabla de fórmulas de impacto ambiental', tabla(['Indicador', 'Fórmula', 'Sustitución'], [
      ['CO2 evitado al año', `Generación anual (kWh) × ${FACTOR_CO2_KG_KWH} kg CO2/kWh`, `${r.gen.toLocaleString('en-US', { maximumFractionDigits: 0 })} kWh × ${FACTOR_CO2_KG_KWH} = ${co2Kg.toLocaleString('en-US', { maximumFractionDigits: 0 })} kg = ${co2Ton.toFixed(1)} ton`],
      ['Árboles equivalentes', `CO2 evitado (kg) ÷ ${CO2_KG_POR_ARBOL_ANIO.toFixed(0)} kg CO2/árbol/año`, `${co2Kg.toLocaleString('en-US', { maximumFractionDigits: 0 })} ÷ ${CO2_KG_POR_ARBOL_ANIO.toFixed(0)} = ${arboles.toLocaleString('en-US', { maximumFractionDigits: 0 })} árboles`],
      ['CO2 acumulado 25 años', 'CO2 evitado al año × 25 (sin descontar degradación de paneles)', `${co2Ton.toFixed(1)} × 25 = ${(co2Ton * 25).toLocaleString('en-US', { maximumFractionDigits: 0 })} ton`],
    ], { small: true, textCols: [1], id: 'g08-calc-formula' })),
  ], r));
  return art;
}

// ---------- 09: como se obtiene el ahorro ----------
function s09(r, _leido, onToggle) {
  const art = crearSeccion(9, 'Cómo se obtiene el ahorro que se presenta', '¿Qué reglas sigue el modelo para calcular el ahorro?', r, onToggle);
  art.append(p('Se calcula mes a mes la energía neta facturable y la factura resultante. En palabras simples, el modelo sigue estas reglas:'));
  // Corrección 2 (encargo 2026-11-19, "7 correcciones de salida"): esta tabla es TEXTO
  // del modelo (las reglas que el parrafo de arriba anuncia), no un grafico opcional --
  // envolverla en graficoToggle() permitia apagarla por separado del parrafo que la
  // anuncia (y asi quedo apagada sin querer en los machotes clonados, ver
  // MACHOTE_ENTRE_TARIFAS.md), dejando la seccion hueca tanto en pantalla como en el
  // PDF. Se quita el toggle individual -- se muestra siempre que la seccion 9 este
  // activa, igual que su parrafo. `id: 'g09-criterios'` se conserva para que siga
  // pudiendose ocultar una fila/columna puntual (tabla(), mas abajo), un control
  // distinto al toggle que se quita aqui.
  art.append(tabla(['Criterio', 'Aplicación'], [
    ['Compensación', 'Medición neta: lo que generan los paneles se resta directo de su consumo del mes, en vez de vendérselo a CFE aparte. Requiere contrato y medidor autorizados.'],
    ['Energía aplicada', 'Cada mes se compara cuánto consumió contra cuánto generaron los paneles ese mismo mes, y se usa el MENOR de los dos — así nunca se le da más ahorro del que realmente generó (no se reserva ningún margen adicional: la generación ya es la producción útil declarada).'],
    ['Excedentes entre meses', 'Si algún mes los paneles generan más de lo que consume, ese sobrante no se guarda para el siguiente mes ni se vende aparte: el modelo no le da ningún valor económico.'],
    [listaConceptos(r.meta.noReducibles), 'Se conserva su monto del recibo (el mismo cada mes), sin presupuestar ahorro adicional.'],
    ...filasCriteriosModelo(r),
    ['BT, factor de potencia, IVA y DAP', 'Se incluye el 2% de baja tensión cuando el recibo lo trae y el IVA 16%. El cargo o bonificación por factor de potencia no se proyecta (no se promete reducirlo ni se cuenta como ahorro). Se conserva el DAP observado cada mes.'],
  ], { textCols: [1], id: 'g09-criterios' }));
  art.append(badgeEstado('supuesto'));
  art.append(avisoCream('Esta estimación no es una refacturación oficial de CFE ni una garantía mínima de ahorro.'));
  return art;
}

// Texto del % de ahorro por mes/bimestre: se arma SIEMPRE con los mismos renglones que muestra la
// tabla (auditoria ID 22, 2026-12: la narrativa afirmaba un patron -- "consumo bajo => % bajo" --
// que la tabla contradecia). Solo afirma lo que se puede leer en la tabla.
function textoVariacionPctAhorro(r) {
  const unidad = r.esBimestral ? 'bimestres' : 'meses';
  const filas = r.rowsPresentacion.filter(x => x.pagoSinSolarMxn);
  if (!filas.length) return '';
  const pct = x => x.ahorroEstimadoMxn / x.pagoSinSolarMxn;
  let min = filas[0], max = filas[0];
  for (const x of filas) { if (pct(x) < pct(min)) min = x; if (pct(x) > pct(max)) max = x; }
  const igual = PCT(pct(max)) === PCT(pct(min));
  const nombresFijos = listaConceptos(r.meta.noReducibles);
  // Bug real reportado por el usuario, 2026-12-17 (Paseo Bravo, PDBT bimestral de
  // verdad, periodoDias=62): esta frase acompaña a la tabla BIMESTRAL (cada fila =
  // 1 bimestre real) pero citaba r.pisoMensual -- el piso de UN SOLO "mes" simulado
  // internamente (la mitad de un bimestre, diasMesEquivalente=periodoDias/2) -- dando
  // "$235.91" en vez del piso bimestral real ($471.81). Mismo criterio ya establecido
  // en s4 (ver "factorBimestral4"/pisoMostrado4, 2026-11-24): cuando la presentacion
  // es bimestral, el piso que corresponde es r.pisoPeriodo (×2 solo si el RECIBO en si
  // es mensual y la presentacion lo agrupa en bimestres forzados, ej. PDBT de 32
  // dias) -- nunca el piso de un "mes" interno de la simulacion.
  const periodoEsMensualForzadoABimestre = r.esBimestral && r.periodoDias && r.periodoDias < 45;
  const refPiso = r.esBimestral
    ? r.pisoPeriodo * (periodoEsMensualForzadoABimestre ? 2 : 1)
    : (r.pisoMensual != null ? r.pisoMensual : r.pisoPeriodo);
  if (igual) {
    return `El % de ahorro es prácticamente el mismo en todos los ${unidad} (${PCT(pct(min))}). ${nombresFijos} se siguen cobrando ` +
      `completos sin importar cuánta energía solar se produzca (ver sección ${refSeccion(4, r)}).`;
  }
  return `El % de ahorro no es igual todos los ${unidad}: en la tabla va de ${PCT(pct(min))} (${min.mes}) a ${PCT(pct(max))} (${max.mes}). ` +
    `La diferencia viene de que ${nombresFijos} se siguen cobrando completos sin importar cuánta energía solar se produzca ` +
    `(ver sección ${refSeccion(4, r)}), de que el pago con paneles nunca baja del piso de ${M(refPiso)}, y de que la duración de cada ` +
    `${r.esBimestral ? 'bimestre' : 'mes'} cambia el consumo y la generación de ese período.`;
}

// ---------- 10: cuanto pagaria y ahorraria ----------
function s10(r, _leido, onToggle) {
  const art = crearSeccion(10, 'Cuánto pagaría y cuánto ahorraría', 'Comparación directa: factura sin solar vs. con solar.', r, onToggle);
  // Presentación en bimestres (2026-11-22): mismo criterio de s07 -- nPeriodosAnio/
  // etiquetaPeriodoSingular/etiquetaUnMes se usan aquí para repartir los promedios
  // anuales y rotular la tabla/párrafos sin tocar ningún total ni cálculo real.
  const nPeriodosAnio10 = r.esBimestral ? 6 : 12;
  const unidadSingular = r.esBimestral ? 'bimestre' : 'mes';
  const unidadAdjetivo = r.esBimestral ? 'bimestral' : 'mensual';
  art.append(graficoToggle('g10-anual', 'Gráfica anual: sin paneles vs. con paneles', barraHorizontal([
    [textoChico('Hoy, sin paneles (al año)'), r.annualbefore, 'var(--cfe-navy,#163b4c)'],
    [textoChico('Con paneles (al año)'), r.annualafter, 'var(--cfe-teal,#21798b)'],
  ]), seccionActivaEnDoc(15, r) ? { notaAlternativa: `Alternativa más detallada: la misma comparación pero ${r.esBimestral ? 'bimestre a bimestre' : 'mes a mes'}, en la sección ${refSeccion(15, r)}.` } : {}));
  art.append(graficoToggle('g10-tabla-comparativa', 'Tabla comparativa sin/con sistema', tabla(['Concepto comparable', 'Sin sistema', 'Con sistema estimado'], [
    ['Gasto anual de referencia', M(r.annualbefore), M(r.annualafter)],
    [`Promedio ${unidadAdjetivo} del año`, M(r.annualbefore / nPeriodosAnio10), M(r.annualafter / nPeriodosAnio10)],
    ['Ahorro anual de factura', '—', M(r.ahorroAnual)],
    [`Ahorro promedio ${unidadAdjetivo}`, '—', M(r.ahorroAnual / nPeriodosAnio10)],
    ['% de ahorro anual', '—', PCT(r.pctAhorro)],
    ['Mantenimiento del primer año', '—', M(r.om1)],
    ['Ahorro neto del primer año', '—', M(r.ahorroAnual - r.om1)],
  ], { id: 'g10-tabla-comparativa' })));
  art.append(p('El ahorro de factura es la diferencia entre pagos de electricidad. El ahorro neto descuenta el ' +
    'mantenimiento; no son cifras que deban sumarse.'));
  art.append(avisoCream('Son estimaciones con las bases descritas. El ahorro real se medirá después de operar, comparando recibos equivalentes y cambios de consumo.'));
  art.append(bloqueCalculo(10, [
    p(`Análisis mes a mes del año de referencia: para cada mes se simula el pago real (sin paneles) y el pago con ` +
      `el sistema propuesto, usando la MISMA fórmula de facturación de la sección ${refSeccion(3, r)}, con una sola tarifa variable por kWh derivada del recibo${r.tarifaVariableKwh != null ? ` ($${r.tarifaVariableKwh.toFixed(5)}/kWh)` : ''}, ` +
      `la misma parte fija cada período y el piso de pago como mínimo -- no es un promedio repartido, ` +
      `es un cálculo independiente por mes con la generación solar y el consumo de ese mes.` +
      (r.esBimestral ? ` La tabla de abajo agrupa esos 12 meses ya calculados en 6 bimestres (sumando cada par)${r.tarifa === 'PDBT' ? ' -- en PDBT la presentación es siempre en bimestres, sin importar los días del período de este recibo en particular' : ', para que coincida con la periodicidad de su recibo'} -- ningún mes se recalcula distinto.` : '')),
    graficoToggle('g10-calc-mensual', r.esBimestral ? 'Tabla bimestral detallada' : 'Tabla mensual detallada',
      tabla([r.esBimestral ? 'Bimestre' : 'Mes', 'Consumo', 'Generación', 'Sin paneles', 'Con paneles', 'Ahorro', r.esBimestral ? '% del bimestre' : '% del mes'], r.rowsPresentacion.map(row => [
        row.mes, `${Math.round(row.consumoExtrapoladoKwh).toLocaleString('en-US')} kWh`, `${Math.round(row.generacionKwh).toLocaleString('en-US')} kWh`,
        M(row.pagoSinSolarMxn), M(row.pagoConSolarEstimadoMxn), M(row.ahorroEstimadoMxn),
        row.pagoSinSolarMxn ? PCT(row.ahorroEstimadoMxn / row.pagoSinSolarMxn) : '—',
      ]), { small: true, id: 'g10-calc-mensual' })),
    p(textoVariacionPctAhorro(r)),
  ], r));
  return art;
}

// ---------- 11: presupuesto resumen ----------
function s11(r, _leido, onToggle) {
  const art = crearSeccion(11, 'Presupuesto y alcance económico', '¿Cuánto cuesta el sistema completo, con IVA?', r, onToggle);
  art.append(graficoToggle('g11-resumen-venta', 'Tabla de resumen de venta', tabla(['Resumen de venta', 'Importe'], [
    ['Subtotal', M(r.ventaSinIva)], ['IVA 16%', M(r.iva)], ['INVERSIÓN TOTAL ESTIMADA', M(r.investment)],
  ], { id: 'g11-resumen-venta' })));
  const cat = agruparPresupuesto(r.materiales);
  art.append(graficoToggle('g11-presupuesto', 'Gráfica del presupuesto agrupado por categoría',
    barraHorizontal(cat.map(([g, v]) => [textoChico(g), v, 'var(--cfe-navy,#163b4c)']))));
  art.append(p(`La inversión contempla los equipos y trabajos agrupados arriba (detalle completo en la sección ${refSeccion(12, r)}` +
    '): módulos, inversor presupuestado, estructura, conexión, protecciones, monitoreo, ingeniería, ' +
    'gestión, flete, montaje y pruebas dentro de las cantidades previstas.'));
  art.append(avisoCream('Los precios deberán actualizarse y confirmarse antes de contratar. El total ya incluye ' +
    'el IVA modelado. No se supone devolución de IVA, deducciones fiscales, subsidios ni financiamiento.'));
  const sumaMateriales = r.materiales.reduce((s, m) => s + m.importeMxn, 0);
  art.append(bloqueCalculo(11, [
    p(`Fórmula: la inversión se arma sumando el precio de cada partida (ya con la contingencia y el margen ` +
      `comercial repartidos proporcionalmente dentro de cada una, no como renglón aparte -- ver sección ${refSeccion(12, r)}), y ` +
      `aplicando IVA una sola vez sobre esa suma.`),
    graficoToggle('g11-calc-formula', 'Tabla de fórmula de inversión', tabla(['Variable', 'Cómo se obtuvo', 'Valor'], [
      ['Subtotal (Suma de materiales)', `Suma de las ${r.materiales.length} partidas de la sección ${refSeccion(12, r)}`, M(sumaMateriales)],
      ['IVA 16%', 'Subtotal × 16%', `${M(sumaMateriales)} × 0.16 = ${M(r.iva)}`],
      ['Inversión total', 'Subtotal + IVA', `${M(r.ventaSinIva)} + ${M(r.iva)} = ${M(r.investment)}`],
    ], { small: true, textCols: [1], id: 'g11-calc-formula' })),
  ], r));
  return art;
}

// ---------- 12: detalle presupuesto ----------
function s12(r, _leido, onToggle) {
  const art = crearSeccion(12, 'Detalle del presupuesto', '¿Qué partidas específicas componen el presupuesto?', r, onToggle);
  // Columna "Precio unitario" agregada a peticion del usuario (2026-11-09, "revisa si
  // falta algun calculo o desarrollo de las operaciones"): antes la tabla solo mostraba
  // cantidad e importe final, sin la operacion real (cantidad x precio unitario =
  // importe) -- el dato (m.unitarioMxn, ya calculado en motor.js tras distribuirMarkup)
  // existia pero no se mostraba en ningun lado.
  art.append(graficoToggle('g12-detalle-presupuesto', 'Tabla de detalle del presupuesto', tabla(['Concepto', 'Cantidad prevista', 'Precio unitario', 'Importe sin IVA'],
    r.materiales.map(m => [m.partida, `${m.cantidad.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${m.unidad}`, M(m.unitarioMxn), M(m.importeMxn)]), { small: true, id: 'g12-detalle-presupuesto' })));
  const sumaPartidas = r.materiales.reduce((s, m) => s + m.importeMxn, 0);
  art.append(p(`Subtotal: ${M(r.ventaSinIva)} · IVA: ${M(r.iva)} · Inversión con IVA: ${M(r.investment)}.`));
  art.append(detalle('Ver detalle', p(
    `Verificación: la suma de las ${r.materiales.length} partidas (${M(sumaPartidas)}) coincide con el Subtotal ` +
    `(${M(r.ventaSinIva)}) de la sección ${refSeccion(11, r)}, donde está la fórmula completa del IVA y la inversión total. Los costos ` +
    'de adquisición, contingencia y margen comercial se reparten de forma proporcional dentro del precio de cada ' +
    'partida — no se exponen como un renglón de utilidad aparte en este documento para el cliente.')));
  art.append(avisoCream('Las capacidades, longitudes y accesorios son provisiones. El modelo de inversor, ' +
    'calibres y cantidades finales se ajustarán mediante ingeniería y estudio vigente antes de contratar.'));
  return art;
}

// ---------- 13: recuperacion ----------
function s13(r, _leido, onToggle) {
  const art = crearSeccion(13, 'En cuánto se recuperaría la inversión', '¿Cuándo deja de deber la inversión y empieza a ganar?', r, onToggle);
  const paybackTxt = r.payback ? `${r.payback.toFixed(1)} años` : 'no calculable con el ahorro actual';
  art.append(p(`Esta es la pregunta más importante de todo el estudio. Con este cálculo, la respuesta es ${paybackTxt}.`));
  if (r.flujo25Rows && r.flujo25Rows.length) {
    art.append(graficoToggle('g13-curva', 'Curva de flujo acumulado a 25 años',
      curvaFlujo(r.flujo25Rows.map(x => [x.anio, x.acumuladoMxn]), r.recuperacionAcumulada)));
  }
  const roi = r.investment ? r.ahorroAnual / r.investment : 0;
  const bc = beneficioCosto(r);
  const reposicionAnio = (r.flujo25Rows || []).find(x => x.reposicionMxn)?.anio;
  // "Recuperación simple" SI resta el mantenimiento anual desde la auditoria ID 22 (2026-12:
  // r.payback = investment/(ahorroAnual - om1)); "ROI anual simple" sigue siendo BRUTO
  // (ahorroAnual/investment)
  // -- son deliberadamente un atajo rapido, distinto de "Recuperación del flujo" (que
  // SI incluye mantenimiento/reposicion/degradacion via flujo25Rows). Antes el texto
  // decia "neto" sin que el numero lo fuera (auditoria 2026-11-06, hallazgo 2) -- ahora
  // dice BRUTO explicitamente, en vez de cambiar el calculo (que es un atajo valido,
  // solo estaba mal rotulado).
  const filasInd = [
    ['Recuperación simple', r.payback ? `${r.payback.toFixed(1)} años: inversión / ahorro NETO del primer año (ahorro de factura − mantenimiento de ${M(r.om1)}).` : 'Sin recuperación con el ahorro del primer año.'],
    ['Recuperación del flujo', r.recuperacionAcumulada ? `${r.recuperacionAcumulada.toFixed(1)} años, considerando degradación, mantenimiento creciente${reposicionAnio ? ` y reposición del inversor en el año ${reposicionAnio}.` : '.'}` : 'No se recupera dentro del horizonte de 25 años.'],
    ['ROI anual simple', `${PCT(roi)}: ahorro BRUTO del primer año (antes de mantenimiento) / inversión.`],
    ['TIR (tasa interna de retorno)', r.tir ? `${PCT(r.tir)} del flujo de 25 años: equivale a la ganancia anual de invertir ese dinero ahí en vez de en otra parte. No es una tasa garantizada.` : 'No calculable con un solo cambio de signo.'],
    ['VAN (valor actual neto) al 10%', `${M(r.van)}: cuánto más valen, en pesos de hoy, los ahorros futuros que lo que costó el sistema.`],
  ];
  if (bc != null) filasInd.push(['Beneficio/costo', `${bc.toFixed(2)}: por cada peso invertido (y gastado en mantenimiento${reposicionAnio ? ' y reposición del inversor' : ''}), regresa ${bc.toFixed(2)} pesos actualizados en ahorros.`]);
  // textCols:[1] -- mismo patron encontrado en el barrido de tabla(..., {id}) de
  // 2026-11-05 continuacion 8: "Resultado y explicación" trae oraciones explicativas
  // completas en cada fila (no solo un numero), igual que el "hito" de condiciones de
  // pago -- se habia quedado fuera de textCols sin que nadie lo reportara todavia.
  art.append(graficoToggle('g13-indicadores', 'Tabla de indicadores (recuperación, ROI, TIR, VAN)', tabla(['Indicador estimado', 'Resultado y explicación'], filasInd, { small: true, textCols: [1], id: 'g13-indicadores' })));
  const escPct = r.escalamientoTarifaPct || 0;
  const escTxt = escPct
    ? `Se supone que la tarifa de CFE sube ${escPct.toFixed(1)}% anual (criterio del estudio, no una cifra oficial de CFE) a partir del año 1.`
    : 'Los precios de electricidad se mantienen constantes como base económica del recibo (sin supuesto de incremento de tarifa).';
  art.append(badgeEstado('supuesto'));
  art.append(avisoCream('Se consideran degradación de 0.5% anual, mantenimiento inicial de 1% de la inversión ' +
    'total (con IVA) que crece 3% anual' + (reposicionAnio ? `, y reposición del inversor en el año ${reposicionAnio}. ` : '. No se incluyó reposición de inversor en este cálculo. ') +
    escTxt + ' No se presentan rendimientos ni recuperación como garantías.'));
  if (r.aplicaIsr) {
    art.append(subtituloChico(13, 'deduccion-isr', 'Deducción fiscal (ISR) -- solo clientes privados/comerciales'));
    art.append(graficoToggle('g13-isr', 'Tabla de indicadores con deducción ISR', tabla(['Indicador con deducción ISR', 'Resultado'], [
      ['Deducción fiscal estimada', `${M(r.ahorroFiscalIsr)} (${r.tasaIsrPct.toFixed(0)}% de ISR sobre el costo antes de IVA)`],
      ['Inversión neta efectiva', M(r.inversionNetaIsr)],
      ['Recuperación simple con ISR', r.paybackNetoIsr ? `${r.paybackNetoIsr.toFixed(1)} años` : 'no calculable'],
      ['VAN neto con ISR', r.vanNetoIsr != null ? M(r.vanNetoIsr) : 'no calculable'],
      ['TIR neta con ISR', r.tirNetoIsr != null ? PCT(r.tirNetoIsr) : 'no calculable'],
    ], { small: true, id: 'g13-isr' })));
    // Id FIJO -- mismo motivo que los anteriores: este bloque solo existe para
    // clientes particulares/comerciales (r.aplicaIsr, "no aplica a gobierno"), asi que
    // el bloqueCalculo(13,...) que viene justo despues se desfasaria entre un cliente
    // de gobierno y uno particular sin esto.
    art.append(campoEditableConId('div', 'aviso-cream', 'Deducción del 100% del costo (antes de IVA) en el ejercicio de la compra, de equipo ' +
      'renovable (Art. 34 fracción XIII LISR) -- este cálculo trata ese beneficio como si se recibiera junto ' +
      'con la inversión; en la práctica se recibe de forma escalonada durante el ejercicio fiscal (pagos ' +
      'provisionales o declaración anual), no el día de la compra, y requiere que el equipo permanezca en ' +
      'operación al menos 5 años (Art. 35 LISR). Es una estimación general, no asesoría fiscal -- confirmar ' +
      'con el contador o fiscalista del cliente antes de prometerlo en una oferta firme. No aplica a ' +
      'gobierno/instituciones públicas.', 's13-isr-aviso'));
  }
  art.append(bloqueCalculo(13, [
    p('Fórmulas con los números reales de este estudio:'),
    graficoToggle('g13-calc-formula', 'Tabla de fórmulas de indicadores', tabla(['Indicador', 'Fórmula', 'Sustitución'], [
      ['Recuperación simple', 'Inversión ÷ ahorro NETO del año 1 (ahorro − mantenimiento)', `${M(r.investment)} ÷ (${M(r.ahorroAnual)} − ${M(r.om1)}) = ${r.payback ? r.payback.toFixed(2) : '—'} años`],
      ['ROI anual simple', 'Ahorro BRUTO del año 1 (antes de mantenimiento) ÷ inversión', `${M(r.ahorroAnual)} ÷ ${M(r.investment)} = ${PCT(roi)}`],
      ['VAN al 10%', 'Σ (flujo neto del año / 1.10^año) − inversión inicial, a 25 años', `${M(r.van)} (ver la curva de flujo arriba)`],
      ['TIR', 'Tasa de descuento que hace VAN = 0 del mismo flujo de 25 años', r.tir ? PCT(r.tir) : 'no calculable (el flujo no cambia de signo una sola vez)'],
    ], { small: true, textCols: [1], id: 'g13-calc-formula' })),
    p('El ahorro de cada año no es el mismo que el del año 1: se degrada 0.5% anual (paneles producen un poco ' +
      `menos con el tiempo)${escPct ? ` y la tarifa de CFE se supone que sube ${escPct.toFixed(1)}% anual` : ''}. El mantenimiento sí crece cada año (3% anual sobre 1% de la inversión total con IVA del primer año).`),
  ], r));
  return art;
}
// beneficioCosto() ahora vive en motor.js (importado arriba) -- auditoria 2026-11-06,
// hallazgo 1: esta copia local y la de propuesta.js se habian desincronizado (esta SI
// incluia la reposicion del inversor en el costo, propuesta.js no), dando un indicador
// mas favorable en el PDF que en pantalla para el mismo estudio. Una sola fuente ahora.

// ---------- 14: flujo 25 años ----------
function s14(r, _leido, onToggle) {
  const art = crearSeccion(14, 'Flujo del proyecto durante 25 años', '¿Cómo se ve el dinero del proyecto año por año?', r, onToggle);
  const flujo25 = r.flujo25Rows || [];
  if (flujo25.length) {
    const reposicionAnio = flujo25.find(x => x.reposicionMxn)?.anio;
    const montoReposicion = flujo25.find(x => x.reposicionMxn)?.reposicionMxn || 0;
    art.append(p(`Año cero: inversión de ${M(r.investment)}. El flujo neto de cada año sigue los mismos supuestos de ` +
      `la sección ${refSeccion(13, r)} (degradación, mantenimiento creciente${reposicionAnio ? `, y los ${M(montoReposicion)} de reposición de ` +
      `inversor en el año ${reposicionAnio}` : ''}). Importes en MXN.`));
    const filasFlujo = flujo25.filter(x => x.anio > 0).map(x => [
      x.reposicionMxn ? `${x.anio} *` : x.anio, M(x.ahorroMxn), M(x.flujoMxn), M(x.acumuladoMxn)]);
    art.append(detalle('Ver tabla completa', tabla(['Año', 'Ahorro factura', 'Flujo neto', 'Acumulado'], filasFlujo, { small: true, id: 'g14-detalle-flujo' })));
    // Id FIJO -- mismo motivo que los anteriores: solo aparece si el inversor se repone
    // dentro del horizonte de 25 años (depende del tamaño del sistema de cada cliente),
    // asi que sin esto el avisoCream de abajo se desfasaria entre clientes.
    if (reposicionAnio) art.append(campoEditableConId('p', null, '* Año con reposición de inversor incluida en el Flujo neto.', 's14-nota-reposicion'));
  } else {
    art.append(p('Flujo a 25 años no disponible para este cálculo.'));
  }
  art.append(avisoCream('El cálculo mensual no da valor a excedentes entre meses ni reduce los cargos por ' +
    'demanda; no incluye crédito, efectos fiscales, valor de rescate ni venta de energía.'));
  if (flujo25.length > 5) {
    const escPct = r.escalamientoTarifaPct || 0;
    const anioEj = flujo25[5]; // año 5, ejemplo intermedio con numeros reales
    art.append(bloqueCalculo(14, [
      p(`Fórmula de cada fila de la tabla (mismos supuestos que la sección ${refSeccion(13, r)}, aplicados año por año):`),
      graficoToggle('g14-calc-formula', 'Tabla de fórmula año por año', tabla(['Variable del año N', 'Fórmula', `Ejemplo con el año ${anioEj.anio} de este estudio`], [
        ['Ahorro del año N', `Ahorro año 1 × (1 − 0.5%)^(N−1) × (1 + ${escPct.toFixed(1)}%)^(N−1)`, `${M(r.ahorroAnual)} ajustado por degradación/escalamiento = ${M(anioEj.ahorroMxn)}`],
        ['Mantenimiento del año N', 'Mantenimiento año 1 × (1 + 3%)^(N−1)', `${M(r.om1)} ajustado = ${M(anioEj.omMxn)}`],
        ['Flujo neto del año N', 'Ahorro del año N − mantenimiento del año N' + (anioEj.reposicionMxn ? ' − reposición del inversor (solo en el año que corresponde)' : ''), M(anioEj.flujoMxn)],
        ['Acumulado al año N', 'Acumulado del año anterior + flujo neto del año N', M(anioEj.acumuladoMxn)],
      ], { small: true, textCols: [1], id: 'g14-calc-formula' })),
      avisoCream(`VAN, TIR y el año exacto de recuperación (punto donde el Acumulado cruza $0) se explican con su ` +
        `propia fórmula en la sección ${refSeccion(13, r)}.`),
    ], r));
  }
  return art;
}

// ---------- 15: pagos mensuales ----------
function s15(r, _leido, onToggle) {
  const unidadSingular15 = r.esBimestral ? 'bimestre' : 'mes';
  const art = crearSeccion(15, `Pagos estimados por ${unidadSingular15} del año de referencia`, `¿Cómo se ve el pago ${r.esBimestral ? 'bimestre a bimestre' : 'mes a mes'}, con y sin paneles?`, r, onToggle);
  const mesesAbrev = r.esBimestral ? r.rowsPresentacion.map(x => x.mes.replace('Bimestre', 'Bim')) : r.rowsPresentacion.map(x => x.mes.slice(0, 3));
  art.append(graficoToggle('g15-mensual', r.esBimestral ? 'Gráfica bimestral: sin solar vs. con solar' : 'Gráfica mensual: sin solar vs. con solar',
    barraAgrupada(mesesAbrev, textoChico('Sin solar'), r.rowsPresentacion.map(x => x.pagoSinSolarMxn), textoChico('Con solar estimado'), r.rowsPresentacion.map(x => x.pagoConSolarEstimadoMxn), { fmt: M }),
    seccionActivaEnDoc(10, r) ? { notaAlternativa: `Alternativa más resumida: la misma comparación pero en total anual, en la sección ${refSeccion(10, r)}.` } : {}));
  art.append(detalle(`Ver tabla ${r.esBimestral ? 'bimestre a bimestre' : 'mes a mes'}`, tabla([r.esBimestral ? 'Bimestre' : 'Mes', 'Sin solar', 'Con solar estimado', 'Ahorro estimado'],
    r.rowsPresentacion.map(x => [x.mes, M(x.pagoSinSolarMxn), M(x.pagoConSolarEstimadoMxn), M(x.ahorroEstimadoMxn)]), { small: true, id: 'g15-detalle-mensual' })));
  art.append(p(`Total anual: ${M(r.annualbefore)} sin solar y ${M(r.annualafter)} con solar. Ahorro estimado: ${M(r.ahorroAnual)}.`));
  art.append(avisoCream(r.esBimestral
    ? 'Los bimestres son un año de referencia climático y de consumo extrapolado, no una fecha prometida de ' +
      'instalación. No se presentan períodos del historial como si ya hubieran operado con paneles.'
    : 'Los meses son un año de referencia climático y de consumo extrapolado, no una fecha ' +
      'prometida de instalación. No se presentan meses del historial como si ya hubieran operado con paneles.'));
  art.append(bloqueCalculo(15, [
    p(`Esta tabla usa exactamente el mismo cálculo mes a mes de la sección ${refSeccion(10, r)} (misma fórmula de facturación de la ` +
      `sección ${refSeccion(3, r)}, aplicada con el consumo y la generación real de cada mes) -- aquí solo se presentan los pesos en ` +
      `lugar del porcentaje de ahorro de cada ${unidadSingular15}. Ver sección ${refSeccion(10, r)} para el detalle fila por fila con el % de ahorro.` +
      (r.esBimestral ? ` La tabla de arriba agrupa esos 12 meses en 6 bimestres (sumando cada par)${r.tarifa === 'PDBT' ? ' -- en PDBT la presentación es siempre en bimestres, sin importar los días del período de este recibo en particular' : ', para que coincida con su recibo'}.` : '')),
  ], r));
  return art;
}

// ---------- 16: que tan cerca del 100% ----------
function s16(r, _leido, onToggle) {
  const art = crearSeccion(16, 'Qué tan cerca se puede llegar al 100% de ahorro', '¿Por qué la propuesta no llega al 100% de ahorro?', r, onToggle);
  art.append(graficoToggle('g16-gauge', 'Medidor de ahorro máximo posible',
    gauge(r.pctMaxPeriodo, textoChico('Ahorro máximo posible de este recibo'), textoChico('del recibo'))));
  art.append(p(`Para ahorrar el 100% de un pago recurrente de ${M(r.pagoRecurrentePeriodo)} por ${r.periodoDias || '?'} ` +
    'días, el pago residual tendría que ser $0.00. La generación anual por sí sola no demuestra ese resultado.'));
  art.append(p('La estimación comercial aquí presentada no llega a ese 100%, por DOS razones distintas e independientes entre sí:'));
  art.append(subtitulo(16, 'piso-estructural', '1. El piso estructural de su tarifa'));
  art.append(p(`El piso estructural de este recibo es ${M(r.pisoPeriodo)} por período (${PCT(r.pctMaxPeriodo)} de ` +
    `ahorro máximo) — ver sección ${refSeccion(4, r)}. Sin importar cuántos paneles se instalen, esta parte de la factura no baja a cero.`));
  art.append(subtitulo(16, 'dap', '2. El alumbrado público (DAP), un cobro aparte'));
  art.append(p('La Ley de Ingresos de cada municipio de Puebla suele fijar una cuota mensual de alumbrado público ' +
    '(DAP), con un descuento (estímulo) cuando el consumo de energía baja lo suficiente (en el municipio de ' +
    'Puebla capital, el menor entre la cuota fija y el 6.5% del importe de energía del período). Este cobro no ' +
    'depende de los paneles ni de la tarifa eléctrica: es un trámite municipal aparte. En el recibo observado se ' +
    'paga la cuota completa; conviene verificar la regla vigente para el municipio específico de este inmueble.'));
  art.append(avisoCream('No se ofrece un porcentaje de ahorro garantizado ni se declara un piso absoluto de pago. ' +
    'El contrato deberá usar un compromiso sustentado en medición, ingeniería y reglas de facturación verificadas.'));
  art.append(bloqueCalculo(16, [
    p(`La fórmula completa del piso estructural (de dónde sale ${M(r.pisoPeriodo)}) y su ahorro máximo ya se muestran, ` +
      `paso a paso, en la sección ${refSeccion(4, r)} -- aquí solo se grafica el resultado (gauge de arriba) junto con la ` +
      `segunda razón (el DAP) que entre las dos explican por qué no se llega al 100%.`),
  ], r));
  return art;
}

// ---------- 17: que falta ----------
// Renumerada: se renderiza como 21 (ver nota en s22, arriba, sobre el reordenamiento).
function s17(r, leido, onToggle) {
  const art = crearSeccion(21, 'Qué hace falta para cerrar el ahorro', '¿Qué pendientes hay antes de ofertar en firme?', r, onToggle);
  art.append(badgeEstado('pendiente'));
  art.append(p('Esta estudio se calculó únicamente con la información del recibo de CFE que se cargó o ' +
    'capturó — sin importar si ese recibo venía completo o no, esto SIEMPRE hace falta confirmar antes de ' +
    'poder ofrecer un presupuesto real y firme de este servicio:'));
  art.append(graficoToggle('g21-pendientes', 'Tabla de pendientes para un presupuesto real', tabla(['Pendiente para un presupuesto real'], REQUISITOS_PRESUPUESTO_REAL.map(x => [x]), { small: true, id: 'g21-pendientes' })));
  const notas = r.notas || [];
  art.append(subtitulo(21, 'notas-calculo', 'Notas específicas de este cálculo'));
  if (notas.length) {
    for (const n of notas) art.append(avisoCream(n));
  } else {
    art.append(avisoCream('Sin pendientes adicionales detectados automáticamente en este recibo en particular.'));
  }
  void leido;
  return art;
}

// ---------- 18: alcance y condiciones ----------
// Renumerada: se renderiza como 22 (ver nota en s22, arriba, sobre el reordenamiento).
function s18(r, _leido, onToggle) {
  const art = crearSeccion(22, 'Alcance, exclusiones y condiciones comerciales', '¿Qué incluye y qué NO incluye el presupuesto?', r, onToggle);
  art.append(p('Incluye provisiones para suministro, montaje, conexión, protecciones, puesta a tierra, ' +
    'monitoreo, ingeniería, documentación, preparación y seguimiento de gestión, flete, pruebas y capacitación básica dentro del presupuesto.'));
  art.append(p('No incluye baterías, respaldo en apagones, refuerzo estructural, sustitución de cubierta, ' +
    'impermeabilización general, cambio de transformador, obra de media tensión ni rehabilitación eléctrica ' +
    'ajena al sistema. Cualquier necesidad adicional se cotizará y aceptará por escrito.'));
  // textCols:[1] -- bug real reportado por el usuario, 2026-11-05 continuacion 8: el hito
  // ("Anticipo al formalizar contrato y validar precio/equipos", etc.) es texto real, pero
  // faltaba en textCols -- por default (sin textCols) solo la columna 0 (el porcentaje) se
  // volvia editable, el hito se quedaba como texto plano sin opcion de editar ni el icono
  // ✓/🌐✕. La columna 0 (porcentaje) se deja editable tambien a proposito -- es contenido
  // comercial estatico (COMERCIAL.pagos), no alimenta ningun calculo del motor, asi que no
  // hay riesgo de sobreescribir en silencio un numero calculado.
  art.append(graficoToggle('g22-condiciones-pago', 'Tabla de condiciones de pago sugeridas', tabla(['Condiciones de pago sugeridas', ''], COMERCIAL.pagos.map(pg => [`${Math.round(pg.porcentaje * 100)}%`, pg.hito]), { textCols: [1], id: 'g22-condiciones-pago' })));
  art.append(p(COMERCIAL.naturalezaCondiciones));
  art.append(detalle('Ver cronograma estimado', tabla(['Etapa', 'Plazo estimado'], COMERCIAL.cronograma, { small: true, textCols: [1], id: 'g22-detalle-cronograma' })));
  art.append(badgeEstado('supuesto'));
  art.append(avisoCream('Los precios deberán actualizarse antes de contratar. Las garantías serán las ' +
    'documentadas para los equipos y trabajos efectivamente suministrados.'));
  return art;
}

// ---------- 19: entrega y mantenimiento ----------
// Renumerada: se renderiza como 23 (ver nota en s22, arriba, sobre el reordenamiento).
function s19(r, _leido, onToggle) {
  const art = crearSeccion(23, 'Entrega, mantenimiento y comprobación del ahorro', '¿Qué se entrega, y cómo se comprueba el ahorro ya operando?', r, onToggle);
  art.append(graficoToggle('g23-entrega', 'Tabla de entrega y comprobación', tabla(['Momento', 'Entrega o comprobación'], [
    ['Antes de obra', 'Plano, diagrama unifilar, memoria eléctrica, cálculo de estructura, modelos, protecciones, alcance y contrato.'],
    ['Al terminar', 'Inventario y números de serie, pruebas, documentación de conexión, manuales y garantías, plano final, acceso al monitoreo y capacitación.'],
    ['Durante operación', 'Registrar producción, importaciones, exportaciones, demanda, consumo y recibos. Revisar limpiezas, conexiones y alarmas.'],
    ['Para medir ahorro', 'Comparar factura sin solar ajustada al consumo real con factura efectivamente pagada, en períodos equivalentes. Separar IVA, DAP, adeudos y cambios tarifarios.'],
  ], { textCols: [1], id: 'g23-entrega' })));
  art.append(p(`El mantenimiento inicial modelado es ${M(r.om1)} al año. Es una provisión económica, no una póliza ` +
    'incluida gratuitamente ni un precio fijo para toda la vida del sistema.'));
  art.append(avisoCream(COMERCIAL.garantiaInstalacion));
  art.append(avisoCream(COMERCIAL.garantiaEquipos));
  return art;
}

// ---------- 20: glosario ----------
// Renumerada: se renderiza como 24 (ver nota en s22, arriba, sobre el reordenamiento).
function s20(r, _leido, onToggle) {
  const art = crearSeccion(24, 'Glosario: términos usados en este estudio', 'Consulta rápida del significado de los términos técnicos.', r, onToggle);
  art.append(graficoToggle('g24-glosario', 'Tabla de glosario de términos', tabla(['Término', 'Qué significa'], [
    ['kWh (kilowatt-hora)', 'La unidad en la que CFE cobra la electricidad: cuánta energía se consumió. Es lo que aparece en su recibo.'],
    ['kW / kWp (kilowatt / kilowatt pico)', 'La potencia (velocidad a la que se consume o se genera electricidad en un instante). "Pico" es la potencia máxima que pueden dar los paneles en condiciones ideales de sol.'],
    ['Demanda contratada', 'En tarifas de negocio/gobierno, la potencia máxima que CFE tiene reservada para ese servicio; se paga por tenerla disponible, exista o no consumo.'],
    ['Medición neta', 'El esquema de CFE donde la energía que generan los paneles se resta de la que se consume, en vez de venderse aparte.'],
    ['Relación de desempeño (PR)', 'Qué tan cerca está la producción real de lo ideal, después de descontar pérdidas (cableado, temperatura, suciedad, eficiencia del inversor).'],
    ['Degradación', 'La pérdida pequeña y normal de producción de los paneles cada año (en este estudio, 0.5% anual).'],
    ['Recuperación simple', 'En cuántos años el ahorro de los primeros años, sumado, iguala lo que costó el sistema — sin considerar que ese ahorro cambia con el tiempo.'],
    ['Recuperación del flujo', 'Lo mismo, pero tomando en cuenta la degradación, el mantenimiento que crece y el cambio de inversor — un cálculo más realista.'],
    ['ROI (retorno sobre la inversión)', 'El ahorro del primer año como porcentaje de lo que costó el sistema.'],
    ['TIR (tasa interna de retorno)', 'La ganancia anual que representa esta inversión, expresada como una tasa de interés — para comparar contra otras inversiones u opciones de ahorro.'],
    ['VAN (valor actual neto)', 'Cuánto vale hoy, en pesos de hoy, el conjunto de ahorros futuros, después de descontar lo que costó el sistema.'],
    ['Beneficio/costo', 'Por cada peso que cuesta el sistema (incluido el mantenimiento), cuántos pesos regresa en ahorros a lo largo de los años.'],
    ['DAP (Derecho de Alumbrado Público)', 'Un cobro aparte que los municipios le piden a CFE que incluya en el recibo, para el alumbrado de las calles — no es parte del consumo de electricidad del predio.'],
    ['CENACE / SCnMEM', 'Cargos que CFE traslada tal cual del operador del mercado eléctrico nacional; no los fija CFE libremente.'],
  ], { small: true, textCols: [1], id: 'g24-glosario' })));
  return art;
}

// ---------- 21: fuentes ----------
// Renumerada: se renderiza como 25 (ver nota en s22, arriba, sobre el reordenamiento).
function s21(r, _leido, onToggle) {
  const art = crearSeccion(25, 'Fuentes y trazabilidad del cálculo', '¿En qué se basa cada número de este estudio?', r, onToggle);
  art.append(graficoToggle('g25-fuentes', 'Tabla de fuentes y trazabilidad', tabla(['Elemento', 'Fuente'], [
    ['Documento principal', `Recibo CFE del servicio ${r.noServicio || 'por confirmar'}${r.periodoDias ? ', período ' + r.periodoDias + ' días' : ''}.`],
    ['Producción', r.metodoGeneracion || 'Criterio preliminar de horas-sol fijas (4.5 h/día × 365 días/año, criterio del usuario), no PVGIS ni irradiancia real del sitio.'],
    ['Marco tarifario', 'Acuerdo CNE 2026, apartados 3.1.2, 5.1, 5.2 y 5.5. sidof.segob.gob.mx/notas/docFuente/5783862'],
    ['Compensación', 'Metodología de medición neta del Anexo I de RES/142/2017 y contrato que corresponda al suministro.'],
    ['DAP', 'Ley de Ingresos del municipio correspondiente para el ejercicio vigente; verificar artículo y porcentaje de estímulo aplicable al inmueble específico.'],
    ['Impacto ambiental', `Factor de emisión de referencia ${FACTOR_CO2_KG_KWH} kg CO2/kWh (Sistema Eléctrico Nacional, SEMARNAT/CFE) y absorción de referencia de árbol urbano.`],
  ], { textCols: [1], id: 'g25-fuentes' })));
  art.append(avisoCream('Se conserva evidencia, archivo de cálculo mensual, presupuesto y flujo financiero. El ' +
    'recibo no acredita un contrato de generación firmado ni un ahorro futuro medido.'));
  return art;
}

// Orden de renderizado NARRATIVO (pedido explicito del usuario, 2026-11-01): resumen ->
// calculo detallado -> escenario/comparativo de la verificacion en sitio -> cierre
// administrativo. Las funciones sNN conservan su nombre historico (no su posicion real
// aqui) -- ver la nota en la definicion de cada una (s17..s25) para el mapeo.
const RENDERERS = [s01, s02, s03, s04, s05, s06, s07, s08, s09, s10, s11, s12, s13, s14, s15, s16, s22, s23, s24, s25, s17, s18, s19, s20, s21];

export const TITULOS_SECCIONES = [
  'Su proyecto, explicado en una página', 'Su recibo: datos comprobados', 'Cómo se forma lo que paga a CFE',
  'Qué cargos pueden disminuir', 'Consumo anual: base disponible', 'Sistema propuesto',
  'Cuánta electricidad podría producir', 'Impacto ambiental estimado', 'Cómo se obtiene el ahorro que se presenta',
  'Cuánto pagaría y cuánto ahorraría', 'Presupuesto y alcance económico', 'Detalle del presupuesto',
  'En cuánto se recuperaría la inversión', 'Flujo del proyecto durante 25 años',
  'Pagos estimados por mes del año de referencia', 'Qué tan cerca se puede llegar al 100% de ahorro',
  'Documento: recibo original de CFE', 'Documento: verificación en sitio',
  'Su proyecto según la verificación en sitio', 'Comparativo: calculado vs. verificación en sitio',
  'Qué hace falta para cerrar el ahorro', 'Alcance, exclusiones y condiciones comerciales',
  'Entrega, mantenimiento y comprobación del ahorro', 'Glosario: términos usados en este estudio',
  'Fuentes y trazabilidad del cálculo',
];

// renderSeccion(numero 1..21, r, leido, onToggle, onEditarTexto, onToggleCalculo,
// onOcultarTexto, onToggleGrafico, onToggleColumna, onToggleFila) -> HTMLElement
// onEditarTexto(id, valorONull, textoDefecto): se llama al salir de un parrafo editado
// (valor = texto nuevo) o al pulsar "Restaurar" (valor = null) -- override de ESTE
// proyecto/cliente nada mas.
// onToggleCalculo(bloque, activo): se llama al marcar/desmarcar el bloque "Cómo se
// calculó" de una seccion -- independiente de onToggle (que apaga la seccion entera).
// El predeterminado GLOBAL para todas las cotizaciones (onGuardarGlobal/onQuitarGlobal,
// textosGlobales.js) se quito a peticion del usuario, 2026-11-13 -- la reutilizacion de
// redaccion entre cotizaciones ahora pasa por el machote (aplicarMachoteAProyecto) y la
// plantilla por tarifa, nunca por un default ciego para cualquier tarifa.
// onOcultarTexto(id, oculto): apaga/prende UN parrafo suelto sin borrar su texto --
// mismo patron que onToggleCalculo pero a nivel de parrafo (ver textosOcultos en
// clientes.js). El parrafo SIEMPRE se ve aqui en pantalla (atenuado si esta oculto),
// el estado es lo que decide si queda incluido.
export function renderSeccion(numero, r, leido, onToggle, onEditarTexto, onToggleCalculo, onOcultarTexto, onToggleGrafico, onToggleColumna, onToggleFila) {
  // Bug real encontrado 2026-11-11: esta asignacion faltaba -- _bloqueadaActual se
  // quedaba SIEMPRE false (su valor inicial), asi que el candado de una definitiva
  // nunca llegaba a desactivar de verdad la edicion de texto, pese a que
  // guardarProyecto() si rechazaba el guardado. Ahora SI se lee de r.bloqueada (ver
  // calcularYRenderizar en app.js, que lo copia de proyectoActual.bloqueada).
  _bloqueadaActual = !!r.bloqueada;
  _rActual = r;
  _overridesActuales = r.textosEditados || {};
  _onEditarTextoActual = onEditarTexto || (() => {});
  _calculosActivosActual = r.calculosActivos || [];
  _onToggleCalculoActual = onToggleCalculo || (() => {});
  _plantillaTarifaActual = leerPlantillaTarifa(r.tarifa);
  _ocultosActuales = r.textosOcultos || {};
  _onOcultarTextoActual = onOcultarTexto || (() => {});
  _graficosExcluidosActual = r.graficosExcluidos || [];
  _onToggleGraficoActual = onToggleGrafico || (() => {});
  _columnasOcultasActual = r.tablaColumnasOcultas || {};
  _filasOcultasActual = r.tablaFilasOcultas || {};
  _onToggleColumnaActual = onToggleColumna || (() => {});
  _onToggleFilaActual = onToggleFila || (() => {});
  // Pedido explicito del usuario, 2026-11-14 (refuerzo "Cotizador por machote"): una
  // seccion apagada (individual, por bloque, o sin datos todavia) ya NO se construye
  // en absoluto -- antes crearSeccion() SIEMPRE armaba el <article> completo (titulo,
  // pregunta, checkbox, nota "🚫 Apagada") y solo lo atenuaba con CSS (vista admin de
  // lo apagado, 2026-11-05). El usuario reporto que un machote con una seccion apagada
  // seguia mostrando ese hueco difuminado en el editor de la cotizacion nueva -- pedido
  // explicito ahora: que no aparezca "difuminada, colapsada ni como un hueco", osea
  // ausente de verdad. El control para volver a prenderla sigue intacto en el indice de
  // secciones (renderIndice en app.js), que lista las 25 por numero/titulo
  // independientemente de que exista o no su <article> en #contenedorSecciones -- no se
  // pierde ninguna forma de reactivarla.
  const activos = seccionesActivasEnOrden(r);
  if (activos.indexOf(numero) + 1 <= 0) return null;
  const fn = RENDERERS[numero - 1];
  return fn(r, leido, onToggle);
}
