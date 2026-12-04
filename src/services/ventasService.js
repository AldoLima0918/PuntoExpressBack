// src/services/ventasService.js
const { query } = require("../../db");

const listarVentas = async ({ desde, hasta, idUsuario, esAdmin, idCaja, busqueda, pagina }) => {
  try {
    const textoBusqueda = typeof busqueda === "string" && busqueda.trim() !== "" ? busqueda.trim() : null;
    const limite = 20;
    const numeroPagina = Number(pagina);
    const paginaSolicitada = Number.isSafeInteger(numeroPagina) && numeroPagina > 0 ? Math.min(numeroPagina, 2147483647) : 1;
    const condiciones = [];
    const params = [];

    // fecha_venta es TIMESTAMP almacenado en hora boliviana.
    if (!textoBusqueda) {
      params.push(desde || "1900-01-01", hasta || "2999-12-31");
      condiciones.push(`v.fecha_venta >= $${params.length - 1}::date AND v.fecha_venta < ($${params.length}::date + INTERVAL '1 day')`);
    }
    if (!esAdmin) {
      params.push(idUsuario ?? null);
      condiciones.push(`v.id_usuario = $${params.length}`);
    }
    let filtroCaja = "";
    if (esAdmin && idCaja) {
      params.push(idCaja);
      filtroCaja = `AND tc.id_caja = $${params.length}`;
      condiciones.push(`EXISTS (SELECT 1 FROM transaccion_caja tc WHERE tc.id_venta = v.id_venta ${filtroCaja})`);
    }
    if (textoBusqueda) {
      params.push(`%${textoBusqueda}%`);
      const idx = params.length;
      condiciones.push(`EXISTS (
        SELECT 1 FROM detalle_venta dv_b
        INNER JOIN tamano_recepcion tr_b ON dv_b.id_tamano_recepcion = tr_b.id_tamano_recepcion
        INNER JOIN persona_recepcion pr_b ON tr_b.id_recepcion = pr_b.id_recepcion
        INNER JOIN persona p_b ON pr_b.id_persona = p_b.id_persona
        WHERE dv_b.id_venta = v.id_venta AND pr_b.tipo = 'recoge'
          AND (p_b.nombres ILIKE $${idx} OR p_b.apellidos ILIKE $${idx}
            OR p_b.carnet ILIKE $${idx} OR p_b.celular ILIKE $${idx}
            OR (p_b.nombres || ' ' || p_b.apellidos) ILIKE $${idx})
      )`);
    }
    const whereClause = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
    params.push(paginaSolicitada);
    const idxPagina = params.length;
    // Una única sentencia: totales y página comparten la misma instantánea.
    // El conjunto filtrado contiene exactamente una fila por venta.
    const result = await query(`
      WITH filtradas AS (
        SELECT v.id_venta, v.fecha_venta, v.descripcion, v.total, v.metodo_pago, v.id_usuario,
               p.nombres AS usuario_nombre, p.apellidos AS usuario_apellido
        FROM venta v
        INNER JOIN usuario u ON v.id_usuario = u.id_usuario
        INNER JOIN persona p ON u.id_persona = p.id_persona
        ${whereClause}
      ), resumen AS (
        SELECT COUNT(*) AS cantidad,
               COALESCE(SUM(total), 0) AS total_general,
               COALESCE(SUM(total) FILTER (WHERE metodo_pago = 'Efectivo'), 0) AS total_efectivo,
               COALESCE(SUM(total) FILTER (WHERE metodo_pago = 'QR'), 0) AS total_qr,
               GREATEST(1, CEIL(COUNT(*)::numeric / ${limite}))::bigint AS total_paginas
        FROM filtradas
      ), navegacion AS (
        SELECT *, LEAST($${idxPagina}::bigint, total_paginas) AS pagina_actual FROM resumen
      ), pagina_ventas AS (
        SELECT * FROM filtradas
        ORDER BY fecha_venta DESC, id_venta DESC
        LIMIT ${limite} OFFSET (SELECT (pagina_actual - 1) * ${limite} FROM navegacion)
      )
      SELECT n.cantidad, n.total_general, n.total_efectivo, n.total_qr, n.total_paginas, n.pagina_actual,
             v.*, tc_elegida.id_caja, c.nombre_caja,
             detalle.codigos_recepcion, cliente.nombres AS cliente_nombre,
             cliente.apellidos AS cliente_apellido, cliente.carnet AS cliente_carnet,
             cliente.celular AS cliente_celular
      FROM navegacion n
      LEFT JOIN pagina_ventas v ON TRUE
      LEFT JOIN LATERAL (
        SELECT tc.id_caja FROM transaccion_caja tc
        WHERE tc.id_venta = v.id_venta ${filtroCaja}
        ORDER BY tc.id_transaccion_caja DESC LIMIT 1
      ) tc_elegida ON TRUE
      LEFT JOIN caja c ON c.id_caja = tc_elegida.id_caja
      LEFT JOIN LATERAL (
        SELECT array_agg(d.codigo_recepcion ORDER BY d.codigo_recepcion) AS codigos_recepcion,
               (array_agg(d.id_recepcion ORDER BY d.codigo_recepcion))[1] AS primera_recepcion
        FROM (
          SELECT DISTINCT r.codigo_recepcion, r.id_recepcion
          FROM detalle_venta dv
          INNER JOIN tamano_recepcion tr ON dv.id_tamano_recepcion = tr.id_tamano_recepcion
          INNER JOIN recepcion r ON tr.id_recepcion = r.id_recepcion
          WHERE dv.id_venta = v.id_venta
        ) d
      ) detalle ON TRUE
      LEFT JOIN LATERAL (
        SELECT p.nombres, p.apellidos, p.carnet, p.celular
        FROM persona_recepcion pr INNER JOIN persona p ON pr.id_persona = p.id_persona
        WHERE pr.id_recepcion = detalle.primera_recepcion AND pr.tipo = 'recoge'
        LIMIT 1
      ) cliente ON TRUE
      ORDER BY v.fecha_venta DESC, v.id_venta DESC`, params);

    const resumen = result.rows[0];
    const ventas = result.rows.filter(v => v.id_venta != null).map(v => ({
      id_venta: v.id_venta,
      fecha_venta: v.fecha_venta,
      descripcion: v.descripcion,
      total: Number(v.total),
      metodo_pago: v.metodo_pago,
      id_usuario: v.id_usuario,
      usuario_nombre: v.usuario_nombre,
      usuario_apellido: v.usuario_apellido,
      id_caja: v.id_caja ?? null,
      nombre_caja: v.nombre_caja ?? null,
      codigos_recepcion: v.codigos_recepcion ?? [],
      codigo_recepcion: v.codigos_recepcion?.[0] ?? null,
      cliente_nombre: v.cliente_nombre ?? null,
      cliente_apellido: v.cliente_apellido ?? null,
      cliente_carnet: v.cliente_carnet ?? null,
      cliente_celular: v.cliente_celular ?? null,
    }));
    const totales = {
      total: Number(resumen.total_general),
      efectivo: Number(resumen.total_efectivo),
      qr: Number(resumen.total_qr),
      cantidad: Number(resumen.cantidad),
    };
    return { success: true, ventas, totales, pagina: Number(resumen.pagina_actual), limite, totalPaginas: Number(resumen.total_paginas) };
  } catch (error) {
    console.error("Error al listar ventas:", error);
    throw error;
  }
};

const listarCajas = async () => {
  try {
    const result = await query(`SELECT id_caja, nombre_caja, total, estado FROM caja ORDER BY id_caja`);
    return { success: true, cajas: result.rows.map(c => ({
      id_caja: c.id_caja, nombre_caja: c.nombre_caja, total: Number(c.total ?? 0), estado: c.estado,
    })) };
  } catch (error) {
    console.error("Error al listar cajas:", error);
    throw error;
  }
};

module.exports = { listarVentas, listarCajas };
