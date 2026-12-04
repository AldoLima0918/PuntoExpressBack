const cajaService = require("../services/cajaService");

const idCajaValido = (valor) => Number.isInteger(Number(valor)) && Number(valor) > 0 && Number(valor) <= 2147483647;

const estado = async (req, res) => {
  try {
    const { idCaja } = req.query;
    const idUsuario = req.user?.id_usuario;
    const rol = req.user?.rol;
    if (!idUsuario) return res.status(401).json({ success: false, message: "Usuario no autenticado" });
    if (idCaja && !idCajaValido(idCaja)) return res.status(400).json({ success: false, message: "Caja inválida" });
    const result = await cajaService.obtenerEstadoCaja({ idUsuario, rol, idCajaQuery: idCaja ? Number(idCaja) : null });
    res.json(result);
  } catch (error) {
    console.error("Error en estado caja:", error);
    res.status(500).json({ success: false, message: "Error interno del servidor" });
  }
};

const listarTransacciones = async (req, res) => {
  try {
    const { desde, hasta, soloMias, idCaja, pagina } = req.query;
    const idUsuario = req.user?.id_usuario;
    const rol = req.user?.rol;
    if (!idUsuario) return res.status(401).json({ success: false, message: "Usuario no autenticado" });
    if (idCaja && !idCajaValido(idCaja)) return res.status(400).json({ success: false, message: "Caja inválida" });
    const result = await cajaService.listarTransacciones({
      desde: desde ? String(desde) : null,
      hasta: hasta ? String(hasta) : null,
      soloMias: soloMias === "1" || soloMias === "true",
      idUsuario, rol, idCajaQuery: idCaja ? Number(idCaja) : null, pagina,
    });
    res.json(result);
  } catch (error) {
    console.error("Error en listarTransacciones:", error);
    res.status(500).json({ success: false, message: "Error interno del servidor" });
  }
};

const registrarMovimiento = async (req, res) => {
  try {
    const { tipo, descripcion, monto, idCaja } = req.body || {};
    const tiposValidos = ["apertura", "cierre", "ingreso", "egreso"];
    if (!tipo || typeof tipo !== "string") return res.status(400).json({ success: false, message: "El tipo de movimiento es obligatorio" });
    if (!tiposValidos.includes(tipo)) return res.status(400).json({ success: false, message: `Tipo inválido. Debe ser uno de: ${tiposValidos.join(", ")}` });
    if (typeof descripcion !== "string" || !descripcion.trim()) return res.status(400).json({ success: false, message: "La descripción es obligatoria" });
    const montoNum = Number(monto);
    if ((typeof monto !== "number" && typeof monto !== "string") || String(monto).trim() === "" || !Number.isFinite(montoNum) || montoNum < 0 || montoNum > 99999999.99 || Number(montoNum.toFixed(2)) !== montoNum) {
      return res.status(400).json({ success: false, message: "El monto debe ser válido, con un máximo de dos decimales" });
    }
    if ((tipo === "ingreso" || tipo === "egreso") && montoNum <= 0) return res.status(400).json({ success: false, message: "El monto debe ser mayor a 0 para ingresos y egresos" });
    const idUsuario = req.user?.id_usuario;
    const rol = req.user?.rol;
    if (!idUsuario) return res.status(401).json({ success: false, message: "Usuario no autenticado" });
    if (idCaja && !idCajaValido(idCaja)) return res.status(400).json({ success: false, message: "Caja inválida" });
    const result = await cajaService.registrarMovimiento({ tipo, descripcion: descripcion.trim(), monto: montoNum, idUsuario, rol, idCajaQuery: idCaja ? Number(idCaja) : null });
    res.status(result.success ? 201 : 400).json(result);
  } catch (error) {
    console.error("Error en registrarMovimiento:", error);
    res.status(400).json({ success: false, message: error.message || "Error al registrar movimiento" });
  }
};

module.exports = { estado, listarTransacciones, registrarMovimiento };
