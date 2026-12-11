FROM node:22-slim
WORKDIR /srv/fixmyunit-backend
COPY fixmyunit-backend/package*.json ./
RUN npm ci --omit=dev
COPY fixmyunit-backend/ ./
COPY fixmyunit-frontend/ ../fixmyunit-frontend/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5000
EXPOSE 5000
USER node
CMD ["sh", "-c", "node database/setup.js && node server.js"]
