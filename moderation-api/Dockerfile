FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/

RUN addgroup -S apigroup && adduser -S apiuser -G apigroup
USER apiuser

EXPOSE 3000
CMD ["node", "src/index.js"]
