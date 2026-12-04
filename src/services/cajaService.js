// src/services/cajaService.js
const { query, pool } = require("../../db");

// ============================================
// HELPER: caja asignada al usuario
// ============================================
const obtenerCajaDeUsuario = async (idUsuario) => {
  const result = await query(
    `SELECT id_caja FROM usuario WHERE id_usuario = $1 AND estado <> 'eliminado'`,
    [idUsuario]
  );
  if (result.rows.length === 0) return null;
  return result.rows[0].id_caja ?? null;
};

// ============================================
// HELPER: caja por id
// ============================================
const obtenerCajaPorId = async (idCaja) => {
  const result = await query(
    `SELECT id_caja, nombre_caja, total, estado FROM caja WHERE id_caja = $1`,
    [idCaja]
  );
  return result.rows[0] ?? null;
};

// ============================================
// HELPER: normaliza fecha a YYYY-MM-DD
// ============================================
const normalizarFecha = (valor) => {
  if (!valor) return null;
  const s = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

// ============================================
// OBTENER ESTADO ACTUAL DE CAJA
// ============================================
const obtenerEstadoCaja = async ({ idUsuario, rol, idCajaQuery }) => {
  try {
    const esAdmin = (rol === "administrador" || rol === "admin");

    if (esAdmin) {
      if (!idCajaQuery) {
        const lista = await query(
          `SELECT id_caja, nombre_caja, total, estado
           FROM caja
           ORDER BY id_caja ASC`
        );

        return {
          success: true,
          caja: null,
          abierta: false,
          total: 0,
          cajas: lista.rows.map((c) => ({
            id_caja: c.id_caja,
            nombre_caja: c.nombre_caja,
            total: Number(c.total),
            estado: c.estado,
          })),
        };
      }

      const caja = await obtenerCajaPorId(Number(idCajaQuery));
      if (!caja) {
        return {
          success: false,
          caja: null,
          abierta: false,
          total: 0,
          message: "La caja seleccionada no existe",
        };
      }

      return {
        success: true,
        caja: {
          id_caja: caja.id_caja,
          nombre_caja: caja.nombre_caja,
          total: Number(caja.total),
          estado: caja.estado,
        },
        abierta: caja.estado === "abierta",
        total: Number(caja.total),
      };
    }

    const idCajaUsuario = await obtenerCajaDeUsuario(idUsuario);

    if (!idCajaUsuario) {
      return {
        success: false,
        caja: null,
        abierta: false,
        total: 0,
        sinCaja: true,
        message: "No tienes una caja asignada. Contacta al administrador.",
      };
    }

    const caja = await obtenerCajaPorId(idCajaUsuario);
    if (!caja) {
      return {
        success: false,
        caja: null,
        abierta: false,
        total: 0,
        sinCaja: true,
        message: "Tu caja asignada ya no existe. Contacta al administrador.",
      };
    }

    return {
      success: true,
      caja: {
        id_caja: caja.id_caja,
        nombre_caja: caja.nombre_caja,
        total: Number(caja.total),
        estado: caja.estado,
      },
      abierta: caja.estado === "abierta",
      total: Number(caja.total),
    };
  } catch (error) {
    console.error("Error al obtener estado de caja:", error);
    throw error;
  }
};

// ============================================
// LISTAR TRANSACCIONES
// ============================================
const listarTransacciones = async ({ desde, hasta, soloMias, idUsuario, rol, idCajaQuery, pagina }) => {
  const limite = 20;
  const solicitada = Math.max(1, Math.min(1000000, Number.parseInt(pagina, 10) || 1));
  const vacio = { success: true, transacciones: [], resumen: { ingresos: 0, egresos: 0, total: 0 }, pagina: 1, limite, total: 0, totalPaginas: 1 };
  if (!idUsuario) throw new Error("Usuario no autenticado");
  const esAdmin = rol === "administrador" || rol === "admin";
  const idCaja = esAdmin ? idCajaQuery : await obtenerCajaDeUsuario(idUsuario);
  if (!idCaja) return vacio;
  const condiciones = ["tc.id_caja = $1"];
  const params = [idCaja];
  const desdeNorm = normalizarFecha(desde);
  const hastaNorm = normalizarFecha(hasta);
  if ((desde && !desdeNorm) || (hasta && !hastaNorm) || (desdeNorm && hastaNorm && desdeNorm > hastaNorm)) {
    return { ...vacio, success: false, message: "Rango de fechas inválido" };
  }
  if (desdeNorm) {
    params.push(desdeNorm);
    condiciones.push(`tc.fecha >= $${params.length}::date`);
  }
  if (hastaNorm) {
    params.push(hastaNorm);
    condiciones.push(`tc.fecha < ($${params.length}::date + INTERVAL '1 day')`);
  }
  if (!esAdmin || soloMias) {
    params.push(idUsuario);
    condiciones.push(`tc.id_usuario = $${params.length}`);
  }
  const where = condiciones.join(" AND ");
  params.push(solicitada, limite);
  const paginaParam = `$${params.length - 1}::int`;
  const limiteParam = `$${params.length}::int`;
  // Una sola sentencia: resumen y página comparten la misma instantánea.
  const result = await query(`
    WITH resumen AS (
      SELECT COUNT(*)::int AS cantidad,
        COALESCE(SUM(tc.monto) FILTER (WHERE tc.tipo_movimiento = 'ingreso'), 0) AS ingresos,
        COALESCE(SUM(tc.monto) FILTER (WHERE tc.tipo_movimiento = 'egreso'), 0) AS egresos
      FROM transaccion_caja tc WHERE ${where}
    ), meta AS (
      SELECT *, GREATEST(1, CEIL(cantidad::numeric / ${limiteParam})::int) AS paginas FROM resumen
    ), pag AS (
      SELECT *, LEAST(${paginaParam}, paginas) AS pagina FROM meta
    ), filas AS (
      SELECT tc.id_transaccion_caja, tc.id_caja,
        to_char(tc.fecha, 'YYYY-MM-DD"T"HH24:MI:SS') AS fecha,
        tc.fecha AS fecha_orden, tc.id_usuario, tc.monto_nuevo, tc.monto_anterior, tc.monto,
        tc.tipo_movimiento, tc.descripcion, tc.id_venta,
        p.nombres AS usuario_nombre, p.apellidos AS usuario_apellido
      FROM transaccion_caja tc
      INNER JOIN usuario u ON tc.id_usuario = u.id_usuario
      INNER JOIN persona p ON u.id_persona = p.id_persona
      WHERE ${where}
      ORDER BY tc.fecha DESC, tc.id_transaccion_caja DESC
      LIMIT ${limiteParam} OFFSET (SELECT (pagina - 1) * ${limiteParam} FROM pag)
    )
    SELECT cantidad, ingresos, egresos, ingresos - egresos AS neto, paginas, pagina,
      COALESCE((SELECT json_agg(to_jsonb(f) - 'fecha_orden' ORDER BY f.fecha_orden DESC, f.id_transaccion_caja DESC) FROM filas f), '[]'::json) AS transacciones
    FROM pag`, params);
  const r = result.rows[0];
  return { success: true, transacciones: r.transacciones.map(t => ({ ...t, monto: Number(t.monto), monto_anterior: Number(t.monto_anterior), monto_nuevo: Number(t.monto_nuevo) })),
    resumen: { ingresos: Number(r.ingresos), egresos: Number(r.egresos), total: Number(r.neto) },
    pagina: Number(r.pagina), limite, total: Number(r.cantidad), totalPaginas: Number(r.paginas) };
};

// ============================================
// REGISTRAR MOVIMIENTO (transacción)
// ============================================
const registrarMovimiento = async ({
  tipo,
  descripcion,
  monto,
  idUsuario,
  rol,
  idCajaQuery,
}) => {
  if (!idUsuario) throw new Error("Usuario no autenticado");
  if (!["apertura", "cierre", "ingreso", "egreso"].includes(tipo)) throw new Error("Tipo inválido");
  if (typeof monto !== "number" || !Number.isFinite(monto) || monto < 0 || monto > 99999999.99 || Number(monto.toFixed(2)) !== monto || (["ingreso", "egreso"].includes(tipo) && monto <= 0)) throw new Error("Monto inválido: máximo dos decimales");
  const centavos = Math.round(monto * 100);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const esAdmin = (rol === "administrador" || rol === "admin");

    let idCaja;
    if (esAdmin) {
      if (!idCajaQuery) {
        throw new Error("Debes seleccionar una caja primero");
      }
      idCaja = Number(idCajaQuery);
    } else {
      const idCajaUsuario = await obtenerCajaDeUsuario(idUsuario);
      if (!idCajaUsuario) {
        throw new Error(
          "No tienes una caja asignada. Contacta al administrador."
        );
      }
      idCaja = idCajaUsuario;
    }

    const cajaRes = await client.query(
      `SELECT id_caja, nombre_caja, total, estado
       FROM caja
       WHERE id_caja = $1
       FOR UPDATE`,
      [idCaja]
    );

    if (cajaRes.rows.length === 0) {
      throw new Error("La caja no existe");
    }

    const { total, estado } = cajaRes.rows[0];
    const montoAnterior = Number(total);
    const estadoActual = estado;
    const anteriorCentavos = Math.round(montoAnterior * 100);
    if ((tipo === "apertura" || tipo === "cierre") && centavos !== anteriorCentavos) {
      throw new Error("El saldo cambió. Actualiza la caja y confirma nuevamente el movimiento.");
    }

    if (tipo === "apertura") {
      if (estadoActual === "abierta") {
        throw new Error("La caja ya está abierta");
      }
    } else {
      if (estadoActual !== "abierta") {
        throw new Error(
          "La caja está cerrada. Realiza la apertura para continuar"
        );
      }
    }

    let montoNuevo;
    let nuevoEstado;

    if (tipo === "apertura") {
      montoNuevo = Number(monto.toFixed(2));
      nuevoEstado = "abierta";
    } else if (tipo === "cierre") {
      montoNuevo = Number(monto.toFixed(2));
      nuevoEstado = "cerrada";
    } else if (tipo === "ingreso") {
      montoNuevo = (anteriorCentavos + centavos) / 100;
      nuevoEstado = "abierta";
    } else {
      if (centavos > anteriorCentavos) {
        throw new Error(
          `No hay suficiente saldo en caja. Disponible: ${montoAnterior.toFixed(2)}`
        );
      }
      montoNuevo = (anteriorCentavos - centavos) / 100;
      nuevoEstado = "abierta";
    }

    if (montoNuevo > 99999999.99) throw new Error("El saldo excede el máximo permitido");

    await client.query(
      `UPDATE caja SET total = $1, estado = $2 WHERE id_caja = $3`,
      [montoNuevo, nuevoEstado, idCaja]
    );

    const txRes = await client.query(
      `INSERT INTO transaccion_caja
         (id_caja, id_usuario, monto_nuevo, monto_anterior, monto,
          tipo_movimiento, descripcion)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id_transaccion_caja, to_char(fecha, 'YYYY-MM-DD"T"HH24:MI:SS') AS fecha`,
      [
        idCaja,
        idUsuario,
        montoNuevo,
        montoAnterior,
        monto,
        tipo,
        descripcion,
      ]
    );

    const userRes = await client.query(
      `SELECT p.nombres, p.apellidos
       FROM usuario u
       INNER JOIN persona p ON u.id_persona = p.id_persona
       WHERE u.id_usuario = $1`,
      [idUsuario]
    );

    await client.query("COMMIT");

    return {
      success: true,
      transaccion: {
        id_transaccion_caja: txRes.rows[0].id_transaccion_caja,
        id_caja: idCaja,
        fecha: txRes.rows[0].fecha,
        id_usuario: idUsuario,
        usuario_nombre: userRes.rows[0]?.nombres ?? "",
        usuario_apellido: userRes.rows[0]?.apellidos ?? "",
        monto_nuevo: montoNuevo,
        monto_anterior: montoAnterior,
        monto,
        tipo_movimiento: tipo,
        descripcion,
        id_venta: null,
      },
      caja: {
        id_caja: idCaja,
        nombre_caja: cajaRes.rows[0].nombre_caja,
        total: montoNuevo,
        estado: nuevoEstado,
      },
      message: `${tipo.charAt(0).toUpperCase() + tipo.slice(1)} registrada`,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al registrar movimiento:", error);
    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  obtenerEstadoCaja,
  listarTransacciones,
  registrarMovimiento,
};