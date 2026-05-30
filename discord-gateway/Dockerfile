FROM node:20-alpine

WORKDIR /app

# Install dependencies first for better layer caching
COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/

# Run as non-root for security
RUN addgroup -S botgroup && adduser -S botuser -G botgroup
USER botuser

CMD ["node", "src/index.js"]
