const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const QRCode = require('qrcode');
const mysql = require('mysql2/promise');
const app = express();

app.use(express.json());

// ============================================
// CONFIGURACIÓN DE BASE DE DATOS
// ============================================
const dbConfig = {
    host: '127.0.0.1',
    user: 'guiapxwx_nodejs',        // CAMBIÁ si usás otro usuario
    password: 'xS9JpjAFAau5R4XK',   // TU NUEVA CONTRASEÑA
    database: 'guiapxwx_guiamoscow'
};

let pool = null;
const clients = new Map();

// ============================================
// CONEXIÓN A BASE DE DATOS
// ============================================
async function initDB() {
    try {
        pool = await mysql.createPool(dbConfig);
        console.log('✅ Conectado a MySQL');
        return true;
    } catch (error) {
        console.error('❌ Error de conexión a MySQL:', error.message);
        return false;
    }
}

// ============================================
// OBTENER O CREAR CLIENTE WHATSAPP
// ============================================
async function getOrCreateClient(botId) {
    if (clients.has(botId)) {
        return clients.get(botId);
    }
    
    const [rows] = await pool.execute(
        'SELECT session_data, nombre_bot FROM whatsapp_bots WHERE id = ?',
        [botId]
    );
    
    if (rows.length === 0) {
        throw new Error('Bot no encontrado');
    }
    
    const bot = rows[0];
    let sessionData = null;
    
    if (bot.session_data) {
        try {
            sessionData = JSON.parse(bot.session_data);
        } catch(e) {}
    }
    
    const client = new Client({
        authStrategy: new LocalAuth({ dataPath: `/home/guiapxwx/whatsapp-bot-service/.wwebjs_auth_${botId}` }),
        puppeteer: {
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        }
    });
    
    client.on('qr', async (qr) => {
        console.log(`📱 QR generado para bot ${botId}`);
        await pool.execute(
            'UPDATE whatsapp_bots SET qr_code = ?, estado = 0 WHERE id = ?',
            [qr, botId]
        );
    });
    
    client.on('authenticated', async (session) => {
        console.log(`✅ Bot ${botId} autenticado`);
        await pool.execute(
            'UPDATE whatsapp_bots SET session_data = ?, estado = 1 WHERE id = ?',
            [JSON.stringify(session), botId]
        );
    });
    
    client.on('ready', async () => {
        console.log(`🚀 Bot ${botId} conectado y listo`);
        await pool.execute('UPDATE whatsapp_bots SET estado = 1 WHERE id = ?', [botId]);
    });
    
    client.on('message', async (message) => {
        const from = message.from;
        const body = message.body;
        
        await pool.execute(
            'INSERT INTO whatsapp_conversaciones (bot_id, cliente_numero, mensaje_recibido) VALUES (?, ?, ?)',
            [botId, from, body]
        );
        
        if (body.toLowerCase().includes('hola')) {
            await message.reply('¡Hola! Soy el asistente automático. ¿En qué puedo ayudarte?');
        }
        
        if (body.toLowerCase().includes('catalogo') || body.toLowerCase().includes('precio')) {
            const [catalogoRow] = await pool.execute('SELECT catalogo FROM whatsapp_bots WHERE id = ?', [botId]);
            if (catalogoRow[0] && catalogoRow[0].catalogo) {
                await message.reply('📋 Te comparto nuestro catálogo. Escribí "productos" para ver todo.');
            }
        }
    });
    
    client.initialize();
    clients.set(botId, client);
    return client;
}

// ============================================
// RUTAS DEL API
// ============================================

// Ruta de prueba (para verificar que la app responde)
app.get('/', (req, res) => {
    res.json({ status: 'ok', message: 'WhatsApp Bot Service running' });
});

app.get('/api/qr/:botId', async (req, res) => {
    const botId = parseInt(req.params.botId);
    
    try {
        const [rows] = await pool.execute('SELECT qr_code FROM whatsapp_bots WHERE id = ?', [botId]);
        
        if (rows.length === 0 || !rows[0].qr_code) {
            await getOrCreateClient(botId);
            res.json({ qr: null, message: 'Generando QR, espera unos segundos...' });
            return;
        }
        
        const qrImage = await QRCode.toDataURL(rows[0].qr_code);
        res.json({ qr: qrImage, status: 'ready' });
        
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/status/:botId', async (req, res) => {
    const botId = parseInt(req.params.botId);
    
    try {
        const [rows] = await pool.execute('SELECT estado FROM whatsapp_bots WHERE id = ?', [botId]);
        res.json({ estado: rows.length > 0 ? rows[0].estado : 0, bot_id: botId });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/disconnect/:botId', async (req, res) => {
    const botId = parseInt(req.params.botId);
    
    try {
        if (clients.has(botId)) {
            await clients.get(botId).destroy();
            clients.delete(botId);
        }
        await pool.execute('UPDATE whatsapp_bots SET estado = 0, session_data = NULL WHERE id = ?', [botId]);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// INICIAR SERVIDOR
// ============================================
async function start() {
    const dbOk = await initDB();
    if (!dbOk) {
        console.log('⚠️ No se pudo conectar a la base de datos. El servicio igual arrancará, pero las rutas de QR fallarán.');
    }
    
    const port = process.env.PORT || 3000;
    app.listen(port, '127.0.0.1', () => {
        console.log(`🚀 Servicio WhatsApp Bot corriendo en puerto ${port}`);
    });
}

start();