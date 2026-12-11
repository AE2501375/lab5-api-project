// The Express application. Middleware order matters:
// security headers -> CORS -> JSON body -> cookies -> CSRF check -> routes.
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const config = require('./config/env');
const securityHeaders = require('./middlewares/securityHeaders');
const { apiLimiter, csrfGuard } = require('./middlewares/security');
const { notFound, errorHandler } = require('./middlewares/errorHandler');
const apiRoutes = require('./routes');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy); // real client IP when behind a proxy
app.use(securityHeaders);

// Only our own frontend may call the API with cookies.
app.use(cors({
  origin: config.corsOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type'],
}));

app.use(express.json({ limit: '20kb', strict: true }));
app.use(cookieParser());
app.use(csrfGuard);

// API responses contain personal data, so they must not be cached.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api', apiLimiter, apiRoutes);

// Optionally serve the website too, so one HTTPS server runs everything.
if (config.frontendDir) app.use(express.static(config.frontendDir, { dotfiles: 'ignore' }));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
