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
app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);

app.use(cors({
  origin: config.corsOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type'],
}));

app.use('/api/requests/:id/photo', express.json({ limit: '3mb', strict: true }));
app.use(express.json({ limit: '20kb', strict: true }));
app.use(cookieParser());
app.use(csrfGuard);

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api', apiLimiter, apiRoutes);

if (config.frontendDir) app.use(express.static(config.frontendDir, { dotfiles: 'ignore' }));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
