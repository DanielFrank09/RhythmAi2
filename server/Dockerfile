FROM node:20-alpine

WORKDIR /app

# copy package metadata first to leverage layer caching
COPY package.json package-lock.json* ./

# install production deps (ws is in dependencies now)
RUN npm install --production

# copy server sources
COPY server ./server

ENV PORT=8080
EXPOSE 8080

CMD ["npm", "run", "start-signaling"]
