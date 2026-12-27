FROM node:20-alpine

WORKDIR /app

# Kopiere package files
COPY package*.json ./

# Install dependencies
RUN npm ci --only=production

# Kopiere App Code
COPY server.js ./

# Create logs directory
RUN mkdir -p logs

# Expose Port
EXPOSE 3000

# Health Check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

# Start Server
CMD ["node", "server.js"]
