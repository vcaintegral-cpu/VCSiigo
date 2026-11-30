# Formatos de entrada

## RECIBIDOS (Procesador XML FE) — estructura verificada el 28-nov-2026
Archivo `RECIBIDOS - <EMPRESA> - <desde> a <hasta>.xlsx`, tres hojas:
- **DOCUMENTOS** (encabezado fila 3, 65 columnas): TIPO DOC EMITIDO, PREFIJO, NUMERO DE FACTURA, NUMERO FACTURA COMPLETO, FECHA DE FACTURA, CUFE, FECHA DE VENCIMIENTO, MONEDA, datos del EMISOR y del COMPRADOR, SUBTOTAL FACTURA, BASE GRAVABLE IMPUESTOS, IVA, CODIGO IVA, TARIFA IVA, INC, RETE IVA, RETE RENTA, RETE ICA, TOTAL IMPUESTOS, TOTAL FACTURA, ANTICIPOS, DESCUENTO/RECARGO GLOBAL, FORMA DE PAGO, MEDIO DE PAGO, NOTA, CODIGO NOTA CREDITO.
- **DETALLE DE FACTURA** (encabezado fila 3, 54 columnas): las columnas del documento más NRO LINEA, CODIGO, CODIGO ESTANDAR, DESCRIPCION, UNIDAD DE MEDIDA, CANTIDAD, PRECIO UNITARIO, SUBTOTAL DE LA FACTURA (de la línea), % DESCUENTO, DESCUENTO, RECARGO, BASE IVA, IVA, % IVA, BASE INC, INC, % INC.
- **PENDIENTES** (encabezado fila 1): NUMERO, CUFE, NIT EMISOR, MOTIVO DEL FALLO (documentos que el procesador no pudo leer → siempre excepción).

Se unen por **CUFE**. Lector: `src/lib/ingesta/recibidos.ts` (`leerRecibidos`, `validarFacturaRecibida`).
Nota: las columnas "% IVA" e "IVA" se distinguen conservando el "%" al normalizar el encabezado.

## Política de IVA por empresa
`empresa_config.politica_impuestos` = `{"iva_compras": {"19": 8977, "5": 8978}}`: el id del IVA de las compras lo fija la empresa según la tarifa del documento (no se predice).
