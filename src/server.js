// Servicio de tiempo real de SIGCENTER: reparte senales, nunca datos de pacientes.
'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const secreto = process.env.WS_SECRET || '';
if (secreto.length < 32) {
    console.error('Falta WS_SECRET (al menos 32 caracteres) en el archivo .env');
    process.exit(1);
}
const puerto = parseInt(process.env.PORT, 10) || 8090;
const escucha = process.env.HOST || '127.0.0.1';

const firma = (texto) => crypto.createHmac('sha256', secreto).update(texto).digest('hex');
const igual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const ahora = () => Math.floor(Date.now() / 1000);
const registro = (texto) => console.log(new Date().toISOString() + ' ' + texto);

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

function difundir(canal, tipo) {
    let enviados = 0;
    wss.clients.forEach((ws) => {
        if (ws.canal === canal && ws.readyState === 1) {
            ws.send(JSON.stringify({ tipo: tipo }));
            enviados++;
        }
    });
    return enviados;
}

const responder = (res, codigo, datos) => {
    res.writeHead(codigo, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(datos));
};

const servidor = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/salud') {
        return responder(res, 200, { ok: true, conectados: wss.clients.size });
    }
    if (req.method !== 'POST' || req.url !== '/publicar') {
        return responder(res, 404, { ok: false });
    }
    let cuerpo = '';
    req.on('data', (trozo) => {
        cuerpo += trozo;
        if (cuerpo.length > 2048) { req.destroy(); }
    });
    req.on('end', () => {
        if (!igual(String(req.headers['x-firma'] || ''), firma(cuerpo))) {
            return responder(res, 403, { ok: false });
        }
        let aviso;
        try { aviso = JSON.parse(cuerpo); } catch (e) { return responder(res, 400, { ok: false }); }
        if (!aviso.canal || Math.abs(ahora() - aviso.t) > 300) {
            return responder(res, 400, { ok: false });
        }
        const enviados = difundir(String(aviso.canal), String(aviso.tipo || ''));
        registro('aviso ' + aviso.tipo + ' -> ' + enviados + ' pantalla(s)');
        return responder(res, 200, { ok: true, enviados: enviados });
    });
});

// Solo se suscribe quien trae una firma vigente entregada por SIGCENTER
servidor.on('upgrade', (req, socket, head) => {
    const q = new URL(req.url, 'http://local').searchParams;
    const canal = q.get('c') || '';
    const vence = parseInt(q.get('e'), 10) || 0;
    socket.on('error', () => {});
    if (!canal || vence < ahora() || !igual(q.get('f') || '', firma('sub|' + canal + '|' + vence))) {
        socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
        ws.canal = canal;
        ws.vivo = true;
        ws.on('pong', () => { ws.vivo = true; });
        ws.on('error', () => {});
    });
});

// Descarta las conexiones que dejaron de responder
setInterval(() => {
    wss.clients.forEach((ws) => {
        if (!ws.vivo) { return ws.terminate(); }
        ws.vivo = false;
        ws.ping();
    });
}, 30000);

servidor.listen(puerto, escucha, () => registro('Tiempo real escuchando en ' + escucha + ':' + puerto));

// Al detener el contenedor se sale de inmediato; las pantallas se reconectan solas
['SIGTERM', 'SIGINT'].forEach((senal) => process.on(senal, () => process.exit(0)));
