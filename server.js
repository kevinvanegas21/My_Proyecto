const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const session = require('express-session');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const path = require("path");
const bcrypt = require('bcrypt');
const QRCode = require('qrcode'); // npm i qrcode

const app = express();
const port = 3000;

// ===================== MIDDLEWARE =====================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(cors({
  origin: (origin, cb) => cb(null, true),  // aceptar cualquier origen, incluso null
  credentials: true
}));


app.use(session({
  secret: 'asdafghjajnalkam6179811',
  resave: false,
  saveUninitialized: true
}));

// Servir archivos estáticos (HTML, CSS, JS, etc.)
app.use(express.static(path.join(__dirname)));

// ===================== CONEXIÓN MYSQL =====================
const connection = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: '',
  database: 'test'
});

// ===================== NODEMAILER =====================
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: 'vanegaskevin256@gmail.com',
    pass: 'grhm lfhe dlve ndit' // contraseña de aplicación
  }
});

// ===========================================================
// LOGIN
// ===========================================================
app.post('/login', async (req, res) => {
  const { correo, contraseña } = req.body || {};
  if (!correo || !contraseña)
    return res.status(400).json({ success: false, mensaje: 'Faltan datos' });

  try {
    const [results] = await connection.query(
      "SELECT * FROM usuarios WHERE correo = ?",
      [correo]
    );
    if (results.length === 0)
      return res.status(401).json({ success: false, mensaje: 'Usuario o contraseña incorrectos' });

    const user = results[0];
    const passwordMatch = (contraseña === user.contraseña); // usa bcrypt.compare si encriptas

    if (!passwordMatch)
      return res.status(401).json({ success: false, mensaje: 'Usuario o contraseña incorrectos' });

    req.session.correo = user.correo;
    req.session.rol = user.roles;

    res.status(200).json({
      success: true,
      mensaje: 'Inicio de sesión correcto',
      correo: user.correo,
      rol: user.roles
    });
  } catch (err) {
    console.log("Error en DB:", err);
    res.status(500).json({ success: false, mensaje: 'Error en la base de datos' });
  }
});

// ===========================================================
// RECUPERAR CONTRASEÑA
// ===========================================================
app.post('/recuperar', async (req, res) => {
  const { correo } = req.body;
  if (!correo) return res.status(400).json({ success: false, mensaje: 'Falta el correo' });

  try {
    const [results] = await connection.query(
      "SELECT * FROM usuarios WHERE correo = ?",
      [correo]
    );

    if (results.length === 0)
      return res.status(404).json({ success: false, mensaje: 'Correo no registrado' });

    const token = crypto.randomBytes(20).toString('hex');
    const expira = new Date(Date.now() + 3600000);
    const expiraMysql = expira.toISOString().slice(0, 19).replace('T', ' ');

    await connection.query(
      "UPDATE usuarios SET reset_token = ?, reset_expira = ? WHERE correo = ?",
      [token, expiraMysql, correo]
    );

    const enlace = `http://localhost:${port}/reset/${token}`;

    await transporter.sendMail({
      from: "Soporte <vanegaskevin256@gmail.com>",
      to: correo,
      subject: "Recuperación de contraseña",
      html: `<p>Haz clic en el siguiente enlace para restablecer tu contraseña:</p>
             <a href="${enlace}">${enlace}</a>`
    });

    res.json({ success: true, mensaje: 'Correo enviado correctamente' });
  } catch (err) {
    console.log("Error en recuperación:", err);
    res.status(500).json({ success: false, mensaje: 'Error interno del servidor' });
  }
});

app.get('/reset/:token', async (req, res) => {
  const { token } = req.params;
  try {
    const [results] = await connection.query(
      "SELECT * FROM usuarios WHERE reset_token = ? AND reset_expira > NOW()",
      [token]
    );
    if (results.length === 0) return res.send("<h2>❌ Enlace inválido o expirado</h2>");
    res.redirect(`/recuperador2.html?token=${token}`);
  } catch (err) {
    console.error("Error en reset GET:", err);
    res.status(500).send("Error interno");
  }
});

app.post('/reset/:token', async (req, res) => {
  const { token } = req.params;
  const { password } = req.body;
  if (!password) return res.status(400).send("❌ Faltan datos");

  try {
    const [results] = await connection.query(
      "SELECT * FROM usuarios WHERE reset_token = ? AND reset_expira > NOW()",
      [token]
    );
    if (results.length === 0) return res.send("❌ Enlace inválido o expirado");

    await connection.query(
      "UPDATE usuarios SET contraseña = ?, reset_token = NULL, reset_expira = NULL WHERE reset_token = ?",
      [password, token]
    );
    res.send("✅ Contraseña cambiada correctamente");
  } catch (err) {
    console.log("Error en reset POST:", err);
    res.status(500).send("Error interno");
  }
});

// ===========================================================
// GENERAR (guarda en BD y devuelve TOKEN)
// ===========================================================
app.post('/api/generar', async (req, res) => {
  try {
    const { nombre, documento, telefono, tipo, ficha, motivo } = req.body;
    if (!nombre || !tipo) return res.status(400).json({ error: 'Faltan datos' });

    const tipoNorm = (tipo || '').toLowerCase();
    const token = crypto.randomBytes(8).toString('hex');

    let personaId = null;
    let visitanteId = null;
    let usos_restantes = null;
    const estado = 'activo';

    if (tipoNorm === 'visitante') {
      const [r] = await connection.query(
        'INSERT INTO visitantes (nombre, documento, telefono, motivo_visita) VALUES (?, ?, ?, ?)',
        [nombre, documento || null, telefono || null, motivo || null]
      );
      visitanteId = r.insertId;
      usos_restantes = 2;
    } else {
      const [r] = await connection.query(
        'INSERT INTO personas_permanentes (nombre, tipo, documento) VALUES (?, ?, ?)',
        [nombre, tipoNorm, documento || null]
      );
      personaId = r.insertId;
    }

    await connection.query(
      'INSERT INTO codigos_qr (token, tipo, persona_id, visitante_id, usos_restantes, estado) VALUES (?, ?, ?, ?, ?, ?)',
      [token, tipoNorm, personaId, visitanteId, usos_restantes, estado]
    );

    res.json({ success: true, token, tipo: tipoNorm, personaId, visitanteId, usos_restantes });
  } catch (err) {
    console.error('Error /api/generar:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ===========================================================
// ESCANEAR CÓDIGO QR -> alterna ingreso/salida y escribe historial
// ===========================================================
app.post('/api/escanear', async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Falta token' });

    // Buscar el código
    const [rows] = await connection.query(
      'SELECT * FROM codigos_qr WHERE token = ?',
      [token]
    );

    // No encontrado
    if (rows.length === 0) {
      await connection.query(
        "INSERT INTO historial (codigo_qr_id, fecha_uso, resultado, accion) VALUES (?, NOW(), ?, ?)",
        [null, 'no encontrado', null]
      );
      return res.status(404).json({ error: 'Código no encontrado' });
    }

    const qr = rows[0];

    // Obtener nombre/tipo del dueño del QR
    let nombre = null;
    let tipo_usuario = qr.tipo;

    if (qr.visitante_id) {
      const [v] = await connection.query('SELECT nombre FROM visitantes WHERE id = ?', [qr.visitante_id]);
      nombre = v[0]?.nombre || null;
    } else if (qr.persona_id) {
      const [p] = await connection.query('SELECT nombre, tipo FROM personas_permanentes WHERE id = ?', [qr.persona_id]);
      if (p[0]) { nombre = p[0].nombre; tipo_usuario = p[0].tipo || tipo_usuario; }
    }

    // Verificar estado
    if (qr.estado === 'vencido') {
      await connection.query(
        "INSERT INTO historial (codigo_qr_id, fecha_uso, resultado, accion) VALUES (?, NOW(), ?, ?)",
        [qr.id, 'vencido', null]
      );
      return res.status(400).json({ error: 'Código vencido' });
    }

    // Determinar próxima ACCION (ingreso/salida)
    const [ult] = await connection.query(
      "SELECT accion FROM historial WHERE codigo_qr_id = ? AND accion IS NOT NULL ORDER BY fecha_uso DESC LIMIT 1",
      [qr.id]
    );
    const ultimaAccion = ult[0]?.accion || null;
    const proximaAccion = (ultimaAccion === 'ingreso') ? 'salida' : 'ingreso';

    // Visitantes: consumen 2 usos
    if (qr.tipo === 'visitante') {
      const nuevosUsos = (qr.usos_restantes || 0) - 1;
      await connection.query('UPDATE codigos_qr SET usos_restantes = ? WHERE id = ?', [nuevosUsos, qr.id]);
      if (nuevosUsos <= 0) {
        await connection.query("UPDATE codigos_qr SET estado = 'vencido' WHERE id = ?", [qr.id]);
      }
      await connection.query(
        "INSERT INTO historial (codigo_qr_id, fecha_uso, resultado, accion) VALUES (?, NOW(), ?, ?)",
        [qr.id, 'válido', proximaAccion]
      );

      return res.json({
        message: `Acceso válido (${proximaAccion})`,
        nombre,
        tipo_usuario,
        accion: proximaAccion,
        usos_restantes: Math.max(nuevosUsos, 0)
      });
    }

    // Permanentes: alternan acción sin límite
    await connection.query(
      "INSERT INTO historial (codigo_qr_id, fecha_uso, resultado, accion) VALUES (?, NOW(), ?, ?)",
      [qr.id, 'válido', proximaAccion]
    );

    return res.json({
      message: `Acceso válido (${proximaAccion})`,
      nombre,
      tipo_usuario,
      accion: proximaAccion
    });

  } catch (err) {
    console.error('Error /api/escanear:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ===========================================================
// HISTORIAL MIXTO (si aún lo usas)
// ===========================================================
app.get('/api/historial', async (req, res) => {
  try {
    const [rows] = await connection.query(`
      SELECT h.id,
             COALESCE(pp.nombre, v.nombre) AS nombre,
             COALESCE(pp.tipo, 'visitante') AS tipo_usuario,
             h.fecha_uso AS fecha_ingreso,
             h.accion,
             h.resultado
      FROM historial h
      LEFT JOIN codigos_qr cq ON cq.id = h.codigo_qr_id
      LEFT JOIN personas_permanentes pp ON pp.id = cq.persona_id
      LEFT JOIN visitantes v ON v.id = cq.visitante_id
      ORDER BY h.fecha_uso DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error('Error /api/historial:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ===========================================================
// NUEVOS: HISTORIAL DE ENTRADAS / SALIDAS
// ===========================================================
app.get('/api/historial/entradas', async (req, res) => {
  try {
    const [rows] = await connection.query(`
      SELECT h.id,
             COALESCE(pp.nombre, v.nombre) AS nombre,
             COALESCE(pp.tipo, 'visitante') AS tipo_usuario,
             h.fecha_uso AS fecha_ingreso,
             h.resultado
      FROM historial h
      LEFT JOIN codigos_qr cq ON cq.id = h.codigo_qr_id
      LEFT JOIN personas_permanentes pp ON pp.id = cq.persona_id
      LEFT JOIN visitantes v ON v.id = cq.visitante_id
      WHERE h.accion = 'ingreso'
      ORDER BY h.fecha_uso DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error('Error /api/historial/entradas:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

app.get('/api/historial/salidas', async (req, res) => {
  try {
    const [rows] = await connection.query(`
      SELECT h.id,
             COALESCE(pp.nombre, v.nombre) AS nombre,
             COALESCE(pp.tipo, 'visitante') AS tipo_usuario,
             h.fecha_uso AS fecha_salida,
             h.resultado
      FROM historial h
      LEFT JOIN codigos_qr cq ON cq.id = h.codigo_qr_id
      LEFT JOIN personas_permanentes pp ON pp.id = cq.persona_id
      LEFT JOIN visitantes v ON v.id = cq.visitante_id
      WHERE h.accion = 'salida'
      ORDER BY h.fecha_uso DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error('Error /api/historial/salidas:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ===========================================================
// (Opcional) Página que verifica token si abres un enlace
// ===========================================================
app.get('/escanear', (req, res) => {
  const token = req.query.token || '';
  const html = `
    <!doctype html><meta charset="utf-8"><title>Verificación de QR</title>
    <div id="out">Verificando...</div>
    <script>
      (async () => {
        const out = document.getElementById('out');
        try {
          const r = await fetch('/api/escanear', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ token: '${token}' })
          });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Error');
          out.innerHTML = '✅ ' + (j.message || 'Acceso válido')
            + '<br>👤 ' + (j.nombre || '-')
            + '<br>🏷️ ' + (j.tipo_usuario || '-')
            + (j.usos_restantes !== undefined ? ('<br>♻️ Usos restantes: ' + j.usos_restantes) : '');
        } catch (e) {
          out.textContent = '❌ ' + e.message;
        }
      })();
    </script>`;
  res.type('html').send(html);
});

// ===========================================================
// INICIAR SERVIDOR
// ===========================================================
app.listen(port, () => {
  console.log(`✅ Servidor corriendo en http://localhost:${port}`);
});
