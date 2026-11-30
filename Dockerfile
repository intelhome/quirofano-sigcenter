FROM node:22-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

USER node
EXPOSE 8090

# node directo (no "npm start") para que reciba SIGTERM al detener el contenedor
CMD ["node", "src/server.js"]
