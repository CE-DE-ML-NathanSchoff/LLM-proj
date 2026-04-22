import express from 'express';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import ticketRoutes from './tsapi';

const app = express();
const PORT = parseInt(process.env.PORT || '8000', 10);

// --- Middleware ---
app.use(cors());
app.use(express.json());

// --- API Routes ---
app.use('/api/tickets', ticketRoutes);

// --- SERVE FRONTEND ---
// 1. Point to the client folder
const clientPath = path.join(__dirname, '..', '..', 'client');
app.use(express.static(clientPath));

// 2. Root Redirect: If user goes to "/", send them to "/user.html"
app.get('/', (req, res) => {
  res.redirect('/user.html');
});

// 3. Admin Redirect: Optional helper
app.get('/admin', (req, res) => {
  res.redirect('/admin.html');
});

// --- HTTPS (mkcert) or HTTP fallback for local dev ---
const certDir = path.join(__dirname, '..', 'certs');
const keyPath = path.join(certDir, 'localhost-key.pem');
const certPath = path.join(certDir, 'localhost.pem');
const tlsFilesOk = fs.existsSync(keyPath) && fs.existsSync(certPath);
const forceHttp =
  process.env.DEV_HTTP === '1' || process.env.DEV_HTTP === 'true';

if (forceHttp || !tlsFilesOk) {
  if (!tlsFilesOk && !forceHttp) {
    console.warn(
      '⚠️  No TLS certs at server/certs/localhost-key.pem + localhost.pem — starting plain HTTP (dev only).'
    );
    console.warn('   For HTTPS: run mkcert per server/certs/README.md, or set DEV_HTTP=1 to silence this.');
  }
  http.createServer(app).listen(PORT, '0.0.0.0', () => {
    console.log('----------------------------------------------------');
    console.log('Server (HTTP dev) listening');
    console.log(`   User Portal:  http://localhost:${PORT}/user.html`);
    console.log(`   Admin Portal: http://localhost:${PORT}/admin.html`);
    console.log('----------------------------------------------------');
  });
} else {
  const httpsOptions = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
  https.createServer(httpsOptions, app).listen(PORT, '0.0.0.0', () => {
    console.log('----------------------------------------------------');
    console.log('Server (HTTPS) listening');
    console.log(`   User Portal:  https://localhost:${PORT}/user.html`);
    console.log(`   Admin Portal: https://localhost:${PORT}/admin.html`);
    console.log('----------------------------------------------------');
  });
}