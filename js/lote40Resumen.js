// Funciones PURAS del resumen del lote 40 (totales por origen, CSV, texto de totales del
// ZIP). Viven aparte de lote40Vista.js a proposito: aquel modulo toca el DOM al cargar y
// no se puede probar en Node, y estas funciones si. Sin dependencias de DOM ni de
// almacenamiento -- solo reciben filas ya armadas ({def, cliente, proyecto, extraInfo?}).
//
// Auditoria 2026-11-29, punto 2: ZIP, CSV y totales deben cubrir los 40 originales,
// los anexados y los independientes, y los montos deben salir SEPARADOS por origen.
import { M } from './util.js';

export function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Origen de una fila: 'Original (40)', 'Anexado' o 'Independiente'.
export function etiquetaOrigenFila(f) {
  if (!f.extraInfo) return 'Original (40)';
  return f.extraInfo.modo === 'anexado' ? 'Anexado' : 'Independiente';
}

// Subcarpeta de una fila dentro del ZIP. Los 40 originales van directo bajo la tarifa
// (ruta de siempre); los extras, en una subcarpeta propia de su origen.
export function subcarpetaOrigenZip(f) {
  if (!f.extraInfo) return '';
  return f.extraInfo.modo === 'anexado' ? 'Anexados/' : 'Independientes/';
}

// Suma inversion y ahorro SOLO de las filas ya calculadas de un mismo origen.
export function montosDeFilas(filas) {
  const calculadas = filas.filter((f) => f.proyecto?.ultimaInversionTotal != null);
  return {
    servicios: filas.length,
    calculados: calculadas.length,
    inversion: calculadas.reduce((s, f) => s + (Number(f.proyecto.ultimaInversionTotal) || 0), 0),
    ahorro: calculadas.reduce((s, f) => s + (Number(f.proyecto.ultimoAhorroAnual) || 0), 0),
  };
}

// Montos por origen, cada uno por separado (nunca un total que mezcle origenes).
export function montosPorOrigen(originales, anexados, independientes) {
  return [
    { origen: 'Original (40)', ...montosDeFilas(originales) },
    { origen: 'Anexados', ...montosDeFilas(anexados) },
    { origen: 'Independientes', ...montosDeFilas(independientes) },
  ];
}

// Texto de totales de un ZIP por tarifa, con cada origen en su propio renglon.
export function textoTotalesPorOrigen(filas, etiquetaTarifa) {
  const originales = filas.filter((f) => !f.extraInfo);
  const anexados = filas.filter((f) => f.extraInfo?.modo === 'anexado');
  const independientes = filas.filter((f) => f.extraInfo && f.extraInfo.modo !== 'anexado');
  const lineas = [`Totales por origen -- ${etiquetaTarifa}`, ''];
  for (const { origen, servicios, calculados, inversion, ahorro } of montosPorOrigen(originales, anexados, independientes)) {
    lineas.push(`${origen}: ${servicios} servicio(s) en este ZIP, ${calculados} calculado(s) · ` +
      `inversión ${M(inversion)} · ahorro anual ${M(ahorro)}`);
  }
  lineas.push('', 'Cada origen se suma por separado; no se mezclan los 40 originales con los anexados ni con los independientes.');
  return lineas.join('\r\n');
}

export function estadoCotizacionLote40(proyecto) {
  if (!proyecto) return { clave: 'sin-crear', etiqueta: '— Sin crear' };
  if (proyecto.definitiva) return { clave: 'definitiva', etiqueta: '✅ Definitiva' };
  if (proyecto.ultimaInversionTotal != null) return { clave: 'calculada', etiqueta: '🧮 Calculada' };
  if (proyecto.formulario) return { clave: 'sin-calcular', etiqueta: '⚠️ Sin calcular' };
  return { clave: 'sin-datos', etiqueta: '⚠️ Sin datos' };
}

// Pedido explicito del usuario, 2026-11-23, en 3 vueltas el mismo dia: mostrar la fecha/hora
// real de la ultima edicion manual (no solo si/no) para poder compararla contra lo que el
// usuario recuerda haber editado. `proyecto.ultimaEdicionManualEn` (clientes.js) es un ISO
// timestamp que SOLO se pone dentro de onEditarTexto/onOcultarTexto (app.js) -- nunca al
// heredar un machote (una heuristica por textosEditados daba falsos positivos).
export function fechaUltimaEdicionManual(proyecto) {
  return proyecto?.ultimaEdicionManualEn || null;
}

// Renglones del CSV del lote: `grupos` viene de agruparLote40PorTarifa(). Regresa el
// texto completo (con BOM lo pone quien descarga). La columna «Origen» va AL FINAL para
// no mover ninguna de las anteriores; al final, un bloque de totales por origen.
export function construirCsvLote(grupos, { originales, anexados, independientes }) {
  const lineas = [['#', 'Inmueble', 'Tarifa', 'RPU', 'RPU alterno', 'Recibo localizado', 'Verificación localizada', 'Pendiente de documentación',
    'Cliente en esta app', 'Cotización en esta app', 'Estado de la cotización', 'Inversión', 'Ahorro anual', 'Actualizado', 'Última edición manual', 'Definitiva', 'Origen'].join(',')];
  for (const { tarifa, filas } of grupos) {
    for (const f of filas) {
      const { def, cliente, proyecto } = f;
      const estado = estadoCotizacionLote40(proyecto);
      const fechaEdicion = fechaUltimaEdicionManual(proyecto);
      lineas.push([
        def.id, csvEscape(def.inmueble), csvEscape(tarifa || ''), def.rpu, csvEscape(def.rpuAlt || ''),
        def.reciboLocalizado ? 'Sí' : 'No', def.verificacionLocalizada ? 'Sí' : 'No', csvEscape(def.pendientes || ''),
        csvEscape(cliente?.nombre || ''), csvEscape(proyecto?.nombre || ''), csvEscape(estado.etiqueta),
        proyecto?.ultimaInversionTotal ?? '', proyecto?.ultimoAhorroAnual ?? '',
        proyecto ? csvEscape(new Date(proyecto.actualizadoEn).toLocaleDateString('es-MX')) : '',
        fechaEdicion ? csvEscape(new Date(fechaEdicion).toLocaleString('es-MX')) : '',
        proyecto?.definitiva ? 'Sí' : 'No',
        csvEscape(etiquetaOrigenFila(f)),
      ].join(','));
    }
  }
  lineas.push('');
  lineas.push(['Totales por origen', 'Servicios', 'Calculados', 'Inversión total', 'Ahorro anual total'].join(','));
  for (const m of montosPorOrigen(originales, anexados, independientes)) {
    lineas.push([csvEscape(m.origen), m.servicios, m.calculados, m.inversion, m.ahorro].join(','));
  }
  return lineas.join('\r\n');
}

// "Nada cambio" se decide con una huella del CONTENIDO real del proyecto (motor.js
// es una funcion pura de esos datos) -- NUNCA con `proyecto.actualizadoEn`: esa
// fecha se actualiza en CUALQUIER guardado (incluido el que hace este mismo cache
// para persistir su propia huella), así que usarla como huella se invalidaria sola
// en el instante de guardarse. Se excluyen a propósito `actualizadoEn`/`creadoEn`
// (bookkeeping, no afecta el PDF) y `analisisGenerado` (el cache no puede incluirse
// a si mismo).
//
// REGLA (auditoria 2026-11-29, punto 6): subir VERSION_FORMATO_ANALISIS en CADA cambio que
// altere el contenido generado -- motor de calculo, doctrina de tarifa o formatos del PDF/Excel.
// La huella hashea solo los DATOS del proyecto, no el codigo que los convierte en documento;
// sin subir este numero, un cambio de codigo deja servir PDF/Excel viejos del cache. Al subirlo
// se invalida todo el cache y cada estudio se regenera desde sus datos guardados (no se
// modifica ningun estudio). Historial: 1 = version original; 2 = el cambio de 9cf4b17 (§4).
export const VERSION_FORMATO_ANALISIS = 2;

// `version` existe solo para que la prueba pueda verificar que cambiar la version cambia la
// huella; el uso real siempre toma VERSION_FORMATO_ANALISIS.
export function fingerprintProyecto(proyecto, version = VERSION_FORMATO_ANALISIS) {
  const { actualizadoEn, creadoEn, analisisGenerado, ...resto } = proyecto;
  const texto = version + '|' + JSON.stringify(resto);
  let h = 0;
  for (let i = 0; i < texto.length; i++) h = (h * 31 + texto.charCodeAt(i)) | 0;
  return h.toString(36);
}
