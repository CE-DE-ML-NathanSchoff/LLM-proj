import express from 'express';
import https from 'https';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import ticketRoutes from './tsapi'; 

const app = express();
const PORT = 8000;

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

// --- HTTPS Configuration ---
// Make sure these file names match exactly what is in your certs folder!
const httpsOptions = {
  key: fs.readFileSync(path.join(__dirname, '..', 'certs', 'localhost-key.pem')),
  cert: fs.readFileSync(path.join(__dirname, '..', 'certs', 'localhost.pem')),
};

// Start Server
https.createServer(httpsOptions, app).listen(PORT, '0.0.0.0', () => {
  console.log('----------------------------------------------------');
  console.log(`✅ Server Running!`);
  console.log(`   User Portal:  https://localhost:${PORT}/user.html`);
  console.log(`   Admin Portal: https://localhost:${PORT}/admin.html`);
  console.log('----------------------------------------------------');
});