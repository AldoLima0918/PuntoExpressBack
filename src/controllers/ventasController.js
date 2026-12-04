// src/controllers/ventasController.js
const ventasService = require("../services/ventasService");

const listar = async (req, res) => {
  try {
    const { desde, hasta, id_caja, busqueda, pagina } = req.query;
    if (!busqueda && (!desde || !hasta)) {
      return res.status(400).json({ success: false, message: "Los parámetros 'desde' y 'hasta' son obligatorios" });
    }
    const idUsuario = req.user?.id_usuario;
    const rol = req.user?.rol;
    const esAdmin = rol === "administrador" || rol === "admin";
    const idCaja = esAdmin && id_caja ? Number(id_caja) : null;
    const textoBusqueda = typeof busqueda === "string" && busqueda.trim() !== "" ? busqueda.trim() : null;
    const result = await ventasService.listarVentas({ desde, hasta, idUsuario, esAdmin, idCaja, busqueda: textoBusqueda, pagina });
    res.json(result);
  } catch (error) {
    console.error("Error en listar ventas controller:", error);
    res.status(500).json({ success: false, message: "Error interno del servidor" });
  }
};

const listarCajas = async (req, res) => {
  try {
    const result = await ventasService.listarCajas();
    res.json(result);
  } catch (error) {
    console.error("Error en listarCajas controller:", error);
    res.status(500).json({ success: false, message: "Error interno del servidor" });
  }
};

module.exports = { listar, listarCajas };
